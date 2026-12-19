import editWorkflow from "../../workflows/edit.json";
import textWorkflow from "../../workflows/text.json";

type WorkflowNode = {
    class_type: string;
    inputs: Record<string, unknown>;
};

type Workflow = Record<string, WorkflowNode>;
type WorkflowKey = "text" | "edit";

const workflows: Record<WorkflowKey, Workflow> = {
    text: textWorkflow as Workflow,
    edit: editWorkflow as Workflow,
};

function createMain(workflowSet: Record<WorkflowKey, Workflow>) {
    const MAX_REFERENCE_IMAGES = 9;
    const QUALITY_STEPS: Record<string, number> = {
        low: 12,
        medium: 20,
        high: 30,
        xhigh: 40,
        max: 50,
    };

    function clone<T>(value: T): T {
        return JSON.parse(JSON.stringify(value));
    }

    function randomSeed() {
        return Math.floor(Math.random() * 2147483646) + 1;
    }

    function snap32(value: number) {
        return Math.max(32, Math.min(8192, Math.round(Number(value) / 32) * 32));
    }

    function parseSize(value: unknown) {
        const match = /^(\d+)\s*x\s*(\d+)$/i.exec(String(value || ""));
        return match ? { width: Number(match[1]), height: Number(match[2]) } : null;
    }

    function extensionFor(mimeType: string) {
        const known: Record<string, string> = {
            "image/png": ".png",
            "image/jpeg": ".jpg",
            "image/webp": ".webp",
            "image/gif": ".gif",
            "image/bmp": ".bmp",
        };
        return known[String(mimeType || "").toLowerCase()] || ".png";
    }

    function errorMessage(error: unknown) {
        const candidate = error as { message?: unknown; response?: { data?: Record<string, unknown> } } | undefined;
        const data = candidate?.response?.data;
        const apiError = data?.error as { message?: unknown } | string | undefined;
        const message = typeof apiError === "string" ? apiError : apiError?.message || data?.message || candidate?.message;
        return typeof message === "string" && message ? message : "ComfyUI 请求失败";
    }

    function isNetworkError(error: unknown) {
        const candidate = error as { code?: unknown; cause?: { code?: unknown } } | undefined;
        return ["ECONNREFUSED", "ECONNABORTED", "ECONNRESET", "ENOTFOUND", "ETIMEDOUT", "ERR_NETWORK"].includes(String(candidate?.code || candidate?.cause?.code || ""));
    }

    async function assertComfyReachable(root: string, utils: any) {
        try {
            await utils.request({ method: "get", url: `${root}/system_stats`, timeout: 5000 });
        } catch {
            throw new Error("MODEL_NETWORK");
        }
    }

    function nodeErrors(data: Record<string, unknown> | undefined) {
        const groups = data?.node_errors as Record<string, { errors?: Array<{ message?: string; details?: string }> }> | undefined;
        if (!groups) return "";
        return Object.entries(groups).flatMap(([nodeId, group]) =>
            (group.errors || []).map((item) => `节点 ${nodeId}：${item.message || item.details || "校验失败"}`),
        ).join("；");
    }

    async function uploadReference(root: string, utils: any, source: string, index: number) {
        let blob: Blob;
        try {
            blob = await utils.toBlob(source);
        } catch (error) {
            throw new Error(`读取参考图片失败：${errorMessage(error)}`);
        }
        const filename = `canvas-h3-image-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}${extensionFor(blob.type)}`;
        const form = new FormData();
        form.append("image", blob, filename);
        form.append("overwrite", "false");
        let uploaded: { name?: string; subfolder?: string; type?: string };
        try {
            uploaded = await utils.request({
                method: "post",
                url: `${root}/upload/image`,
                data: form,
                timeout: 120000,
            });
        } catch (error) {
            if (isNetworkError(error)) throw new Error("MODEL_NETWORK");
            throw new Error(`上传参考图片到 ComfyUI 失败：${errorMessage(error)}`);
        }
        if (!uploaded?.name) throw new Error("ComfyUI 上传参考图片后没有返回文件名");
        return uploaded.subfolder ? `${uploaded.subfolder}/${uploaded.name}` : uploaded.name;
    }

    function cleanPrompt(prompt: string, mode: WorkflowKey) {
        let value = prompt.trim();
        if (mode === "text") {
            value = value.replace(/^参考图片编号：[^\n]*\n\n/, "");
        } else {
            value = value.replace(/图片\s*(\d+)/g, "<Picture $1>");
        }
        return value;
    }

    function resolveMode(requested: unknown, images: unknown[]): WorkflowKey {
        const value = String(requested || "auto").toLowerCase();
        if (value === "text" || value === "generation" || value === "t2i") return "text";
        if (value === "edit" || value === "image-edit" || value === "i2i") return "edit";
        return images.length ? "edit" : "text";
    }

    async function prepareEditReferences(workflow: Workflow, root: string, utils: any, images: unknown[]) {
        const references = images.slice(0, MAX_REFERENCE_IMAGES);
        for (let index = 0; index < references.length; index += 1) {
            const uploaded = await uploadReference(root, utils, String(references[index]), index);
            const loadId = String(9001 + index);
            workflow[loadId] = { class_type: "LoadImage", inputs: { image: uploaded } };
            workflow["1"].inputs[`reference_images.ref_image_${index}`] = [loadId, 0];
        }
    }

    async function submitWorkflow(root: string, workflow: Workflow, utils: any, taskId?: string) {
        let response: any;
        try {
            response = await utils.request({
                method: "post",
                url: `${root}/prompt`,
                headers: { "content-type": "application/json" },
                data: {
                    prompt: workflow,
                    client_id: taskId
                        ? `ic-${taskId}`
                        : (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
                            ? crypto.randomUUID()
                            : `infinite-canvas-h3-image-${Date.now()}`),
                    workflow_metadata: { total_nodes: Object.keys(workflow).length },
                },
                timeout: 60000,
            });
        } catch (error) {
            if (isNetworkError(error)) throw new Error("MODEL_NETWORK");
            throw new Error(`提交 ComfyUI 工作流失败：${errorMessage(error)}`);
        }
        const validation = nodeErrors(response);
        if (validation) throw new Error(`ComfyUI 工作流校验失败：${validation}`);
        if (!response?.prompt_id) throw new Error("ComfyUI 没有返回任务 ID");
        return String(response.prompt_id);
    }

    async function cancelComfyPrompt(root: string, promptId: string, utils: any) {
        const cancelSignal = new AbortController().signal;
        const cancelled = await utils.request({
            method: "post",
            url: `${root}/api/jobs/${encodeURIComponent(promptId)}/cancel`,
            data: {},
            signal: cancelSignal,
            timeout: 30000,
        }).then(() => true, () => false);
        if (cancelled) return;
        await Promise.allSettled([
            utils.request({
                method: "post",
                url: `${root}/queue`,
                data: { delete: [promptId] },
                signal: cancelSignal,
                timeout: 30000,
            }),
            utils.request({
                method: "post",
                url: `${root}/interrupt`,
                data: { prompt_id: promptId },
                signal: cancelSignal,
                timeout: 30000,
            }),
        ]);
    }

    function historyError(history: any) {
        if (!history || history.status?.status_str !== "error") return "";
        const messages = Array.isArray(history.status.messages) ? history.status.messages.flat() : [];
        return messages.map((item: any) => typeof item === "string" ? item : item?.message || JSON.stringify(item)).filter(Boolean).join("；") || "ComfyUI 执行失败";
    }

    function historyCompleted(history: any) {
        if (!history) return false;
        return history.status?.completed === true || history.status?.status_str === "success" || Boolean(history.outputs && Object.keys(history.outputs).length);
    }

    function collectImages(history: any) {
        const outputs = history?.outputs || {};
        const ordered: any[] = [];
        if (outputs["2"]) ordered.push(outputs["2"]);
        for (const [nodeId, output] of Object.entries(outputs)) {
            if (nodeId !== "2") ordered.push(output);
        }
        const files: any[] = [];
        const seen = new Set<string>();
        for (const output of ordered) {
            for (const item of output?.images || []) {
                if (!item?.filename || item.type && item.type !== "output") continue;
                if (!/\.(png|jpe?g|webp|bmp|tiff?)$/i.test(String(item.filename))) continue;
                const id = `${item.subfolder || ""}/${item.filename}`;
                if (seen.has(id)) continue;
                seen.add(id);
                files.push(item);
            }
        }
        return files;
    }

    return async function main(params: any) {
        const { prompt, images = [], options = {}, modelTaskId, utils } = params;
        const root = String(params.baseUrl || "").replace(/\/+$/, "");
        if (!root) throw new Error("请先在渠道设置中填写 ComfyUI 服务地址");
        const mode = resolveMode(options.workflow, images);
        const promptText = cleanPrompt(String(prompt || ""), mode);
        if (!promptText) throw new Error("H3 Image Tela 需要提示词");
        if (mode === "edit" && !images.length) throw new Error("H3 Image Tela 图片编辑至少需要 1 张参考图");
        await assertComfyReachable(root, utils);

        const workflow = clone(workflowSet[mode]);
        workflow["1"].inputs.prompt = promptText;
        const target = parseSize(options.size) || { width: 2048, height: 2048 };
        workflow["1"].inputs.width = snap32(target.width);
        workflow["1"].inputs.height = snap32(target.height);
        const quality = String(options.quality || "auto").toLowerCase();
        const steps = QUALITY_STEPS[quality];
        workflow["1"].inputs.steps = typeof steps === "number" ? steps : 0;
        workflow["1"].inputs.seed = randomSeed();
        if (mode === "edit") await prepareEditReferences(workflow, root, utils, images);

        const promptId = await submitWorkflow(root, workflow, utils, typeof modelTaskId === "string" ? modelTaskId : undefined);
        const signal = params.signal as AbortSignal | undefined;
        let cancelRequest: Promise<void> | undefined;
        const cancel = () => {
            cancelRequest ??= cancelComfyPrompt(root, promptId, utils);
        };
        signal?.addEventListener("abort", cancel, { once: true });
        if (signal?.aborted) cancel();
        let history: any;
        try {
            history = await utils.poll(
                () => utils.request({ method: "get", url: `${root}/history/${encodeURIComponent(promptId)}`, timeout: 30000 }),
                (data: any) => {
                    const item = data?.[promptId];
                    if (!item) return null;
                    const failure = historyError(item);
                    if (failure) throw new Error(`ComfyUI 执行失败：${failure}`);
                    return historyCompleted(item) ? item : null;
                },
                { intervalMs: 1500, timeoutMs: 1800000 },
            );
        } finally {
            signal?.removeEventListener("abort", cancel);
            if (cancelRequest) await cancelRequest;
        }
        const files = collectImages(history).slice(0, 1);
        if (!files.length) throw new Error("ComfyUI 已执行完成，但没有找到输出图片");

        const results = [];
        for (const file of files) {
            const query = new URLSearchParams({
                filename: String(file.filename || ""),
                subfolder: String(file.subfolder || ""),
                type: String(file.type || "output"),
            });
            let blob: Blob;
            try {
                blob = await utils.request({
                    method: "get",
                    url: `${root}/view?${query.toString()}`,
                    responseType: "blob",
                    timeout: 600000,
                });
            } catch (error) {
                throw new Error(`下载 ComfyUI 图片失败：${errorMessage(error)}`);
            }
            if (!(blob instanceof Blob) || !blob.size) throw new Error("ComfyUI 返回了空的图片文件");
            results.push(await utils.toDataUrl(blob));
        }
        return results;
    };
}

const source = `const __name = (value) => value;\nconst WORKFLOWS = ${JSON.stringify(workflows)};\nconst main = (${createMain.toString()})(WORKFLOWS);`;

export const h3ImageTelaCallScript = {
    name: "H3 Image Tela 图片工作流",
    description: "H3 Image Tela 节点调用本地 ComfyUI-Mie-Tela 的 MieTelaImage 工作流：支持文生图和参考图指令编辑（<Picture 1> 参考图编号）。",
    capability: "image" as const,
    source,
};
