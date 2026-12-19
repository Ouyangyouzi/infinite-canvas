import framesWorkflow from "../../workflows/frames.json";
import referenceWorkflow from "../../workflows/reference.json";
import textWorkflow from "../../workflows/text.json";

type WorkflowNode = {
    class_type: string;
    inputs: Record<string, unknown>;
};

type Workflow = Record<string, WorkflowNode>;

const workflows: Record<"text" | "frames" | "reference", Workflow> = {
    text: textWorkflow as Workflow,
    frames: framesWorkflow as Workflow,
    reference: referenceWorkflow as Workflow,
};

function createMain(workflowSet: Record<"text" | "frames" | "reference", Workflow>) {
    const MODELS = {
        checkpointFl2va: "MiniMax-H3\\minimax_h3_fl2va_pruned_int8_convrot.safetensors",
        checkpointRef2va: "MiniMax-H3\\minimax_h3_ref2va_pruned_int8_convrot.safetensors",
        textEncoder: "MiniMax-H3\\qwen3vl_32b_minimax_h3_int8_convrot.safetensors",
        videoVae: "MiniMax-H3\\minimax_h3_video_vae_int8_convrot.safetensors",
        audioVae: "MiniMax-H3\\minimax_h3_audio_vae_fp32.safetensors",
        pikaFl2va: "MiniMax-H3\\pika_h3_flex_fl2va_v1_bf16.safetensors",
        pikaRef2va: "MiniMax-H3\\pika_h3_flex_ref2va_v1_bf16.safetensors",
        taoMate: "MiniMax-H3\\TaoMate-H3-3step-ComfyUI.safetensors",
        upscaler: "minimax_h3_latent_upscaler_3d_conv_v1\\minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors",
    };
    const FIRST_SAMPLER = { text: "68", frames: "69", reference: "57" };
    const PROMPT_NODE = "9";
    const SECOND_SAMPLER = "70";
    const VIDEO_COMBINE = "46";
    const SAVE_VIDEO = "47";
    const MAX_IMAGES = 9;
    const MAX_AUDIOS = 3;

    function clone<T>(value: T): T {
        return JSON.parse(JSON.stringify(value));
    }

    function snap32(value: number) {
        return Math.max(32, Math.round(Number(value) / 32) * 32);
    }

    function unscale32(target: number, scale: number) {
        return Math.max(32, Math.round(target / scale / 32) * 32);
    }

    function parseSize(value: unknown) {
        const match = /^(\d+)\s*x\s*(\d+)$/i.exec(String(value || ""));
        if (!match) return null;
        const width = Number(match[1]);
        const height = Number(match[2]);
        if (width === 1280 && (height === 704 || height === 720)) return { width, height: 736 };
        return { width, height };
    }

    function randomSeed() {
        return Math.floor(Math.random() * 2147483646) + 1;
    }

    function fileValue(uploaded: { name: string; subfolder?: string } | undefined) {
        if (!uploaded) return undefined;
        return uploaded.subfolder ? `${uploaded.subfolder}/${uploaded.name}` : uploaded.name;
    }

    function extensionFor(mimeType: string, fallback: string) {
        const known: Record<string, string> = {
            "image/png": ".png",
            "image/jpeg": ".jpg",
            "image/webp": ".webp",
            "image/gif": ".gif",
            "video/mp4": ".mp4",
            "video/webm": ".webm",
            "video/quicktime": ".mov",
            "audio/mpeg": ".mp3",
            "audio/wav": ".wav",
            "audio/x-wav": ".wav",
            "audio/ogg": ".ogg",
            "audio/flac": ".flac",
        };
        return known[String(mimeType || "").toLowerCase()] || fallback;
    }

    function errorMessage(error: unknown) {
        const candidate = error as { message?: unknown; response?: { data?: Record<string, unknown> } } | undefined;
        const data = candidate?.response?.data;
        const apiError = data?.error as { message?: unknown } | string | undefined;
        const message = typeof apiError === "string" ? apiError : apiError?.message || data?.message || candidate?.message;
        return typeof message === "string" && message ? message : "ComfyUI 请求失败";
    }

    function nodeErrors(data: Record<string, unknown> | undefined) {
        const groups = data?.node_errors as Record<string, { errors?: Array<{ message?: string; details?: string }> }> | undefined;
        if (!groups) return "";
        return Object.entries(groups).flatMap(([nodeId, group]) =>
            (group.errors || []).map((item) => `节点 ${nodeId}：${item.message || item.details || "校验失败"}`),
        ).join("；");
    }

    async function uploadReference(root: string, utils: any, source: string, kind: string, index: number) {
        let blob: Blob;
        try {
            blob = await utils.toBlob(source);
        } catch (error) {
            throw new Error(`读取参考素材失败：${errorMessage(error)}`);
        }
        const filename = `canvas-${kind}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}${extensionFor(blob.type, kind === "video" ? ".mp4" : kind === "audio" ? ".wav" : ".png")}`;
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
            throw new Error(`上传参考素材到 ComfyUI 失败：${errorMessage(error)}`);
        }
        if (!uploaded?.name) throw new Error("ComfyUI 上传参考素材后没有返回文件名");
        return uploaded as { name: string; subfolder?: string; type?: string };
    }

    function addSecondPass(workflow: Workflow, mode: "text" | "frames" | "reference", seed: number, width: number, height: number) {
        const firstSampler = FIRST_SAMPLER[mode];
        const isReference = mode === "reference";
        workflow["7"] = {
            class_type: "MieTelaAddLoRA",
            inputs: { lora: MODELS.taoMate, strength: 0.75, apply_mode: "auto" },
        };
        workflow["10"] = {
            class_type: "MieTelaH3Models",
            inputs: {
                checkpoint: isReference ? MODELS.checkpointRef2va : MODELS.checkpointFl2va,
                text_encoder: MODELS.textEncoder,
                video_vae: MODELS.videoVae,
                audio_vae: MODELS.audioVae,
                lora_stack: ["7", 0],
            },
        };
        workflow["8"] = {
            class_type: "LatentUpscaleModelLoader",
            inputs: { model_name: MODELS.upscaler },
        };
        workflow["9b"] = {
            class_type: "MiniMaxH3LatentUpscaleWithModel",
            inputs: {
                model: ["8", 0],
                samples: [firstSampler, isReference ? 2 : 3],
                width,
                height,
            },
        };
        if (isReference) {
            workflow["26"] = {
                class_type: "MieTelaRef2VAReferences",
                inputs: {},
            };
        }
        workflow[SECOND_SAMPLER] = {
            class_type: isReference ? "MieTelaRef2VASamplerV2" : "MieTelaFL2VASamplerV2",
            inputs: {
                model: ["10", 0],
                prompt: [PROMPT_NODE, 0],
                samples: ["9b", 0],
                start_from: "input latent",
                seed,
                steps: 3,
                sampler: "euler",
                scheduler: "default",
                denoise: 0.2,
                options: ["4", 0],
                video_shift: 12,
                audio_shift: 3,
                ...(mode === "frames" ? { references: ["5", 0] } : {}),
                ...(isReference ? { references: ["26", 0] } : {}),
            },
        };
        workflow[VIDEO_COMBINE].inputs.images = [SECOND_SAMPLER, 2];
        workflow[VIDEO_COMBINE].inputs.audio = [firstSampler, 1];
    }

    function addPikaNativeUpscale(workflow: Workflow, mode: "text" | "frames" | "reference", width: number, height: number) {
        workflow["85"] = {
            class_type: "MieTelaNativeUpscaleSettings",
            inputs: {
                upscale_model: MODELS.upscaler,
                mode: "M+N",
                scale: 2,
                refine_denoise: 0.2,
                options: ["4", 0],
                low_res_steps: 4,
                high_res_steps: 2,
                split_sigma: 0,
            },
        };
        workflow[FIRST_SAMPLER[mode]].inputs.options = ["85", 0];
        workflow[FIRST_SAMPLER[mode]].inputs.steps = 6;
        workflow[FIRST_SAMPLER[mode]].inputs.sampler = "pika_6";
        workflow[FIRST_SAMPLER[mode]].inputs.denoise = 1;
        if (mode === "frames") {
            const baseWidth = unscale32(width, 2);
            const baseHeight = unscale32(height, 2);
            workflow["77"].inputs.megapixels = Math.max(0.1, Math.min(4, (baseWidth * baseHeight) / 1_000_000));
        }
    }

    function historyCompleted(history: any) {
        if (!history) return false;
        if (history.status?.completed === true || history.status?.status_str === "success") return true;
        return Boolean(history.outputs && Object.keys(history.outputs).length);
    }

    function historyError(history: any) {
        if (!history || history.status?.status_str !== "error") return "";
        const messages = Array.isArray(history.status.messages) ? history.status.messages.flat() : [];
        return messages.map((item: any) => typeof item === "string" ? item : item?.message || JSON.stringify(item)).filter(Boolean).join("；") || "ComfyUI 执行失败";
    }

    function queueHasPrompt(queue: any, promptId: string) {
        if (!queue || typeof queue !== "object") return null;
        const lists = [queue.queue_running, queue.queue_pending, queue.pending, queue.running];
        let sawList = false;
        for (const list of lists) {
            if (!Array.isArray(list)) continue;
            sawList = true;
            for (const item of list) {
                const id = Array.isArray(item) ? item[1] : item?.prompt_id || item?.promptId;
                if (String(id || "") === promptId) return true;
            }
        }
        return sawList ? false : null;
    }

    function videoFile(output: any) {
        const fallback: any[] = [];
        for (const key of ["videos", "gifs", "images"]) {
            for (const item of output?.[key] || []) {
                if (!item?.filename || item.type && item.type !== "output") continue;
                if (/\.(mp4|webm|mov|mkv)$/i.test(String(item.filename))) return item;
                if (key === "videos" || key === "gifs") fallback.push(item);
            }
        }
        return fallback[0] || null;
    }

    function collectVideo(history: any) {
        const outputs = history?.outputs || {};
        const saved = videoFile(outputs[SAVE_VIDEO]);
        if (saved) return saved;
        for (const [nodeId, output] of Object.entries(outputs)) {
            if (nodeId === SAVE_VIDEO) continue;
            const video = videoFile(output);
            if (video) return video;
        }
        return null;
    }

    async function readHistory(root: string, promptId: string, utils: any) {
        const data = await utils.request({
            method: "get",
            url: `${root}/history/${encodeURIComponent(promptId)}`,
            timeout: 30000,
        });
        return data?.[promptId] || data?.[String(promptId)] || null;
    }

    async function inspectHistory(root: string, history: any, utils: any) {
        const failure = historyError(history);
        if (failure) return { status: "failed", message: `ComfyUI 执行失败：${failure}` };
        if (!historyCompleted(history)) return { status: "pending" };
        const file = collectVideo(history);
        if (!file) return { status: "failed", message: "ComfyUI 已执行完成，但没有找到视频输出文件" };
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
            return { status: "failed", message: `下载 ComfyUI 视频失败：${errorMessage(error)}` };
        }
        if (!(blob instanceof Blob) || !blob.size) return { status: "failed", message: "ComfyUI 返回了空的视频文件" };
        return {
            status: "completed",
            result: {
                blob,
                mimeType: blob.type && blob.type !== "application/octet-stream" ? blob.type : "video/mp4",
            },
        };
    }

    async function queryTask(root: string, taskId: string, utils: any) {
        const separator = taskId.indexOf(":");
        const submittedAt = separator > 0 ? Number(taskId.slice(0, separator)) : 0;
        const promptId = separator > 0 ? taskId.slice(separator + 1) : taskId;
        let history: any;
        try {
            history = await readHistory(root, promptId, utils);
        } catch (error) {
            throw new Error(`查询 ComfyUI 任务失败：${errorMessage(error)}`);
        }
        if (history) return inspectHistory(root, history, utils);
        if (submittedAt && Date.now() - submittedAt > 15000) {
            let queue: any = null;
            try {
                queue = await utils.request({ method: "get", url: `${root}/queue`, timeout: 15000 });
            } catch {
                queue = null;
            }
            if (queueHasPrompt(queue, promptId) === false) {
                await utils.sleep(750);
                const late = await readHistory(root, promptId, utils).catch(() => null);
                if (late) return inspectHistory(root, late, utils);
                return { status: "failed", message: "ComfyUI 任务已不在队列中（可能被取消、清理或服务已重启）" };
            }
        }
        return { status: "pending" };
    }

    async function submitWorkflow(root: string, workflow: Workflow, utils: any, modelTaskId?: string) {
        if (!modelTaskId) throw new Error("缺少画布任务 ID，无法建立 ComfyUI 进度追踪");
        let response: any;
        try {
            response = await utils.request({
                method: "post",
                url: `${root}/prompt`,
                headers: { "content-type": "application/json" },
                data: {
                    prompt: workflow,
                    client_id: `ic-${modelTaskId}`,
                    workflow_metadata: { total_nodes: Object.keys(workflow).length },
                },
                timeout: 60000,
            });
        } catch (error) {
            throw new Error(`提交 ComfyUI 工作流失败：${errorMessage(error)}`);
        }
        const validation = nodeErrors(response);
        if (validation) throw new Error(`ComfyUI 工作流校验失败：${validation}`);
        if (!response?.prompt_id) throw new Error("ComfyUI 没有返回任务 ID");
        const promptId = String(response.prompt_id);
        return {
            id: `${Date.now()}:${promptId}`,
            cancel: {
                url: `${root}/api/jobs/${encodeURIComponent(promptId)}/cancel`,
                body: {},
                fallbacks: [
                    { url: `${root}/queue`, body: { delete: [promptId] } },
                    { url: `${root}/interrupt`, body: { prompt_id: promptId } },
                ],
            },
        };
    }

    return async function main(params: any) {
        const { model, prompt, images = [], videos = [], audios = [], options = {}, taskId, modelTaskId, utils } = params;
        const root = String(params.baseUrl || "").replace(/\/+$/, "");
        if (!root) throw new Error("请先在渠道设置中填写 ComfyUI 服务地址");
        if (taskId) return queryTask(root, String(taskId), utils);

        const promptText = String(prompt || "").trim();
        if (!promptText) throw new Error("Tela H3 需要提示词");
        const rawMode = String(options.mode || "frames").toLowerCase();
        const hasReferenceMedia = videos.length > 0 || audios.length > 0 || images.length > 2;
        const mode: "text" | "frames" | "reference" = rawMode === "reference" || hasReferenceMedia
            ? "reference"
            : images.length ? "frames" : "text";
        if (mode === "reference" && !images.length && !videos.length) {
            throw new Error("Tela H3 参考生视频至少需要 1 张参考图或 1 段参考视频");
        }
        if (mode === "frames" && !images.length) throw new Error("Tela H3 图生视频需要首帧图片");

        const pass = String(options.pass || "").toLowerCase();
        const pikaNative = pass === "pika42" || pass === "native" || /4\s*\+\s*2|pika.?4.?2|原生放大/i.test(String(model || ""));
        const twoPass = !pikaNative && (pass === "second" || pass === "two-pass" || pass === "2" || /二采|two.?pass|2.?pass/i.test(String(model || "")));
        const workflow = clone(workflowSet[mode]);
        const seed = randomSeed();
        const seconds = Math.min(120, Math.max(1, Number(options.seconds) || (mode === "frames" ? 15 : 10)));
        workflow[PROMPT_NODE].inputs.value = promptText;
        workflow["51"].inputs.value = seconds;
        workflow[FIRST_SAMPLER[mode]].inputs.seed = seed;
        const target = parseSize(options.size) || { width: 960, height: 544 };
        const width = snap32(Number(target.width));
        const height = snap32(Number(target.height));
        if (pikaNative) addPikaNativeUpscale(workflow, mode, width, height);
        else if (twoPass) addSecondPass(workflow, mode, seed, width, height);

        if (mode === "text" || mode === "reference") {
            if (twoPass) {
                workflow["3"].inputs.width = snap32(width * 0.675);
                workflow["3"].inputs.height = snap32(height * 0.675);
            } else if (pikaNative) {
                workflow["3"].inputs.width = unscale32(width, 2);
                workflow["3"].inputs.height = unscale32(height, 2);
            } else {
                workflow["3"].inputs.width = width;
                workflow["3"].inputs.height = height;
            }
        }

        if (mode === "frames") {
            if (!pikaNative) {
                const ratio = twoPass ? 0.5 : 1;
                const baseWidth = Math.max(32, Math.round(width * ratio / 32) * 32);
                const baseHeight = Math.max(32, Math.round(height * ratio / 32) * 32);
                workflow["77"].inputs.megapixels = Math.max(0.1, Math.min(4, (baseWidth * baseHeight) / 1_000_000));
            }
            const uploaded = [];
            for (let index = 0; index < Math.min(2, images.length); index += 1) {
                uploaded.push(await uploadReference(root, utils, images[index], "image", index));
            }
            workflow["1"].inputs.image = fileValue(uploaded[0]);
            workflow["5"].inputs.first_frame = ["77", 0];
            if (uploaded[1]) {
                workflow["82"] = { class_type: "LoadImage", inputs: { image: fileValue(uploaded[1]) } };
                workflow["83"] = {
                    class_type: "ImageScaleToTotalPixels",
                    inputs: { image: ["82", 0], upscale_method: "area", megapixels: 1, resolution_steps: 1 },
                };
                workflow["5"].inputs.last_frame = ["83", 0];
            }
        } else if (mode === "reference") {
            let nextId = 9301;
            const addNode = (classType: string, inputs: Record<string, unknown>) => {
                const id = String(nextId++);
                workflow[id] = { class_type: classType, inputs };
                return id;
            };
            const referenceImages: Array<[string, number]> = [];
            for (let index = 0; index < Math.min(MAX_IMAGES, images.length); index += 1) {
                const uploaded = await uploadReference(root, utils, images[index], "image", index);
                referenceImages.push([addNode("LoadImage", { image: fileValue(uploaded) }), 0]);
            }
            let referenceVideo: [string, number] | undefined;
            if (videos[0]) {
                const uploaded = await uploadReference(root, utils, videos[0], "video", 0);
                referenceVideo = [addNode("LoadVideo", { file: fileValue(uploaded) }), 0];
            }
            const referenceAudios: Array<[string, number]> = [];
            for (let index = 0; index < Math.min(MAX_AUDIOS, audios.length); index += 1) {
                const uploaded = await uploadReference(root, utils, audios[index], "audio", index);
                referenceAudios.push([addNode("LoadAudio", { audio: fileValue(uploaded) }), 0]);
            }
            const referenceNodes = [workflow["5"].inputs];
            if (twoPass) referenceNodes.push(workflow["26"].inputs);
            for (const references of referenceNodes) {
                referenceImages.forEach((link, index) => { references[`reference_images.ref_image_${index}`] = link; });
                if (referenceVideo) references.reference_video = referenceVideo;
                referenceAudios.forEach((link, index) => {
                    references[index === 0 ? "reference_audio" : `additional_reference_audio.audio_${index - 1}`] = link;
                });
            }
        }

        return submitWorkflow(root, workflow, utils, String(modelTaskId || ""));
    };
}

const source = `const __name = (value) => value;\nconst WORKFLOWS = ${JSON.stringify(workflows)};\nconst main = (${createMain.toString()})(WORKFLOWS);`;

export const telaCallScript = {
    name: "Tela-H3 视频工作流",
    description: "Tela-H3 节点调用本地 ComfyUI-Mie-Tela V2 工作流：支持文生视频、首尾帧图生视频和参考生视频。采样可选一采、二采放大（Pika 一采→Latent Upscale→TaoMate 3 步细化）或 Pika 4+2 原生放大（官方 MieTelaNativeUpscaleSettings，M+N=4+2、scale=2）。",
    capability: "video" as const,
    source,
};
