import baseTextWorkflow from "../../workflows/base-text.json";
import colorDepthWorkflow from "../../workflows/color-depth.json";
import editWorkflow from "../../workflows/edit.json";
import textWorkflow from "../../workflows/text.json";

type WorkflowNode = {
    class_type: string;
    inputs: Record<string, unknown>;
};

type Workflow = Record<string, WorkflowNode>;

type WorkflowKey = "text" | "base-text" | "edit" | "color-depth";

const workflows: Record<WorkflowKey, Workflow> = {
    text: textWorkflow as Workflow,
    "base-text": baseTextWorkflow as Workflow,
    edit: editWorkflow as Workflow,
    "color-depth": colorDepthWorkflow as Workflow,
};

function createMain(workflowSet: typeof workflows) {
    const MAX_EDIT_IMAGES = 4;
    const QUALITY_STEPS: Record<string, number> = {
        low: 15,
        medium: 25,
        high: 40,
        max: 50,
    };

    function clone<T>(value: T): T {
        return JSON.parse(JSON.stringify(value));
    }

    function randomSeed() {
        return Math.floor(Math.random() * 2147483646) + 1;
    }

    function snap16(value: number) {
        return Math.max(256, Math.round(Number(value) / 16) * 16);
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

    // Free ComfyUI's cached models and any resident Mie-Tela video worker before a MOSS run.
    // A resident Tela worker can hold ~8 GB of VRAM; without this preflight the MOSS text
    // encoder has to stream weights and a single prompt can take minutes instead of seconds.
    // ComfyUI's /free endpoint is also hooked by ComfyUI-Mie-Tela to stop its resident workers.
    async function releaseComfyVram(root: string, utils: any) {
        try {
            await utils.request({
                method: "post",
                url: `${root}/free`,
                headers: { "content-type": "application/json" },
                data: { unload_models: true, free_memory: true },
                timeout: 60000,
            });
        } catch {
            // Older ComfyUI builds without /free: keep going, the prompt still runs.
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
        const filename = `canvas-moss-edit-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}${extensionFor(blob.type)}`;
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

    function replacePrompt(value: unknown, prompt: string): unknown {
        if (value === "{{PROMPT}}") return prompt;
        if (Array.isArray(value)) return value.map((item) => replacePrompt(item, prompt));
        if (value && typeof value === "object") {
            return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replacePrompt(item, prompt)]));
        }
        return value;
    }

    function resolveMode(requested: unknown, images: unknown[]): WorkflowKey {
        const value = String(requested || "auto").toLowerCase();
        if (value === "color-depth" || value === "control") return "color-depth";
        if (value === "base-text" || value === "edit") return value;
        if (value === "auto" || !value) return images.length ? "edit" : "text";
        return "text";
    }

    function configureLatents(workflow: Workflow, mode: WorkflowKey, options: Record<string, unknown>, count: number) {
        const target = parseSize(options.size);
        const width = target ? snap16(target.width) : 0;
        const height = target ? snap16(target.height) : 0;
        if (mode === "edit" || mode === "color-depth") {
            for (const node of Object.values(workflow)) {
                if (node.class_type === "EmptyFlux2LatentImage" || node.class_type === "EmptyLatentImage") {
                    node.inputs.batch_size = count;
                }
            }
            if (width && height) {
                const decodeId = mode === "edit" ? "38" : "9";
                const saveId = mode === "edit" ? "9" : "85";
                workflow.moss_output_scale = {
                    class_type: "ImageScale",
                    inputs: {
                        image: [decodeId, 0],
                        upscale_method: "lanczos",
                        width,
                        height,
                        crop: "center",
                    },
                };
                workflow[saveId].inputs.images = ["moss_output_scale", 0];
            }
            return;
        }
        const fallback = { width: 1024, height: 1024 };
        const outputWidth = width || fallback.width;
        const outputHeight = height || fallback.height;
        for (const node of Object.values(workflow)) {
            if (node.class_type === "EmptyFlux2LatentImage" || node.class_type === "EmptyLatentImage") {
                node.inputs.width = outputWidth;
                node.inputs.height = outputHeight;
                node.inputs.batch_size = count;
            }
        }
    }

    function configureSeeds(workflow: Workflow) {
        for (const node of Object.values(workflow)) {
            if (node.class_type === "KSampler") node.inputs.seed = randomSeed();
            else if (node.class_type === "SamplerCustom") node.inputs.noise_seed = randomSeed();
            else if (node.class_type === "TextGenerateV2") node.inputs["sampling_mode.seed"] = randomSeed();
        }
    }

    function configureQuality(workflow: Workflow, quality: unknown) {
        const steps = QUALITY_STEPS[String(quality || "auto").toLowerCase()];
        if (!steps) return;
        for (const node of Object.values(workflow)) {
            if (["KSampler", "KSamplerAdvanced", "BasicScheduler"].includes(node.class_type)) {
                node.inputs.steps = steps;
            }
        }
    }

    function addSpeedAcceleration(workflow: Workflow) {
        for (const [nodeId, node] of Object.entries(workflow)) {
            if (node.class_type !== "KSampler" || !Array.isArray(node.inputs.model)) continue;
            const steps = Number(node.inputs.steps) || 25;
            const speedId = `${nodeId}_moss_speed`;
            workflow[speedId] = {
                class_type: "TESpeedMoss",
                inputs: {
                    model: node.inputs.model,
                    attention: "default",
                    step_cache: steps >= 40 ? "te_predictor 2" : "te_predictor",
                    reuse_threshold: 0.12,
                    start_percent: 0.2,
                    end_percent: 0.8,
                    predictor_error_limit: 0.06,
                    uncond_cache: false,
                    verbose: false,
                },
            };
            node.inputs.model = [speedId, 0];
            node.inputs.sampler_name = "euler";
            node.inputs.scheduler = "simple";
        }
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
        const files: any[] = [];
        const seen = new Set<string>();
        for (const output of Object.values(history?.outputs || {}) as any[]) {
            for (const key of ["images", "gifs"]) {
                for (const item of output?.[key] || []) {
                    if (!item?.filename || item.type && item.type !== "output") continue;
                    if (!/\.(png|jpe?g|webp|bmp|tiff?)$/i.test(String(item.filename))) continue;
                    const id = `${item.subfolder || ""}/${item.filename}`;
                    if (seen.has(id)) continue;
                    seen.add(id);
                    files.push(item);
                }
            }
        }
        return files;
    }

    async function runEdit(workflow: Workflow, root: string, utils: any, images: unknown[], mask: unknown) {
        const sources = images.slice(0, MAX_EDIT_IMAGES);
        const uploaded = [];
        for (let index = 0; index < sources.length; index += 1) {
            uploaded.push(await uploadReference(root, utils, String(sources[index]), index));
        }
        workflow["8"].inputs.image = uploaded[0];
        for (let index = 1; index < uploaded.length; index += 1) {
            const loadId = `moss_edit_load_${index}`;
            const scaleId = `moss_edit_scale_${index}`;
            workflow[loadId] = { class_type: "LoadImage", inputs: { image: uploaded[index] } };
            workflow[scaleId] = {
                class_type: "ImageScaleToTotalPixels",
                inputs: {
                    image: [loadId, 0],
                    upscale_method: "lanczos",
                    megapixels: 1,
                    resolution_steps: 16,
                },
            };
            for (const node of Object.values(workflow)) {
                if (node.class_type === "TextEncodeMOSSImageEdit") node.inputs[`images.image_${index}`] = [scaleId, 0];
            }
        }
        if (mask) {
            const uploadedMask = await uploadReference(root, utils, String(mask), uploaded.length);
            workflow["28"] = {
                class_type: "VAEEncode",
                inputs: {
                    pixels: ["29", 0],
                    vae: ["34", 0],
                },
            };
            workflow["moss_mask_load"] = { class_type: "LoadImage", inputs: { image: uploadedMask } };
            workflow["moss_mask_scale"] = {
                class_type: "ImageScale",
                inputs: {
                    image: ["moss_mask_load", 0],
                    upscale_method: "lanczos",
                    width: ["27", 0],
                    height: ["27", 1],
                    crop: "disabled",
                },
            };
            workflow["moss_mask_to_mask"] = {
                class_type: "ImageToMask",
                inputs: {
                    image: ["moss_mask_scale", 0],
                    channel: "red",
                },
            };
            workflow["moss_noise_mask"] = {
                class_type: "SetLatentNoiseMask",
                inputs: {
                    samples: ["28", 0],
                    mask: ["moss_mask_to_mask", 0],
                },
            };
            workflow["37"].inputs.latent_image = ["moss_noise_mask", 0];
        }
    }

    async function runColorDepth(workflow: Workflow, root: string, utils: any, images: unknown[]) {
        const uploaded = await uploadReference(root, utils, String(images[0]), 0);
        workflow["55"].inputs.image = uploaded;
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
                            : `infinite-canvas-moss-${Date.now()}`),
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

    return async function main(params: any) {
        const { prompt, images = [], options = {}, modelTaskId, utils } = params;
        const root = String(params.baseUrl || "").replace(/\/+$/, "");
        if (!root) throw new Error("请先在渠道设置中填写 ComfyUI 服务地址");
        const promptText = String(prompt || "").trim();
        if (!promptText) throw new Error("MOSS 需要提示词");
        await assertComfyReachable(root, utils);

        const mode = resolveMode(options.workflow, images);
        if (mode === "edit" && !images.length) throw new Error("MOSS 图片编辑至少需要 1 张参考图片");
        if (mode === "color-depth" && !images.length) throw new Error("MOSS 颜色与深度控制至少需要 1 张参考图片");
        const workflow = clone(workflowSet[mode]);
        for (const node of Object.values(workflow)) {
            node.inputs = replacePrompt(node.inputs, promptText) as Record<string, unknown>;
        }
        const count = Math.max(1, Math.min(4, Math.floor(Number(options.count) || 1)));
        configureLatents(workflow, mode, options, count);
        configureQuality(workflow, options.quality);
        configureSeeds(workflow);
        if (String(options.speed || "auto").toLowerCase() !== "off") addSpeedAcceleration(workflow);
        if (mode === "edit") await runEdit(workflow, root, utils, images, options.mask);
        else if (mode === "color-depth") await runColorDepth(workflow, root, utils, images);

        await releaseComfyVram(root, utils);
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
                { intervalMs: 1500, timeoutMs: 900000 },
            );
        } finally {
            signal?.removeEventListener("abort", cancel);
            if (cancelRequest) await cancelRequest;
        }
        const files = collectImages(history).slice(0, count);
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

export const mossCallScript = {
    name: "MOSS 图片工作流",
    description: "MOSS 图片节点调用本机 ComfyUI：支持文本生图、Base 文本生图、图片编辑和颜色与深度控制。",
    capability: "image" as const,
    source,
};
