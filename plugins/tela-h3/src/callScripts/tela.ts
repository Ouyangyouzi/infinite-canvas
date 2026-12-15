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
    const SECOND_SAMPLER = "70";
    const VIDEO_COMBINE = "46";
    const SAVE_VIDEO = "47";
    const MAX_IMAGES = 9;
    const MAX_VIDEOS = 1;
    const MAX_AUDIOS = 3;

    function clone<T>(value: T): T {
        return JSON.parse(JSON.stringify(value));
    }

    function snap32(value: number) {
        return Math.max(32, Math.round(Number(value) / 32) * 32);
    }

    function parseSize(value: unknown) {
        const match = /^(\d+)\s*x\s*(\d+)$/i.exec(String(value || ""));
        return match ? { width: Number(match[1]), height: Number(match[2]) } : null;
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

    function addSecondPass(workflow: Workflow, mode: "text" | "frames" | "reference", seed: number) {
        const firstSampler = FIRST_SAMPLER[mode];
        const isReference = mode === "reference";
        workflow["7"] = {
            class_type: "MieTelaAddLoRA",
            inputs: { lora: MODELS.taoMate, strength: 0.75, apply_mode: "branch" },
        };
        workflow["8"] = {
            class_type: "LatentUpscaleModelLoader",
            inputs: { model_name: MODELS.upscaler },
        };
        workflow["9"] = {
            class_type: "MiniMaxH3LatentUpscaleWithModel",
            inputs: {
                model: ["8", 0],
                samples: [firstSampler, 3],
                width: 1280,
                height: 704,
            },
        };
        workflow[SECOND_SAMPLER] = {
            class_type: isReference ? "MieTelaRef2VASampler" : "MieTelaFL2VASampler",
            inputs: {
                samples: ["9", 0],
                checkpoint: isReference ? MODELS.checkpointRef2va : MODELS.checkpointFl2va,
                text_encoder: MODELS.textEncoder,
                video_vae: MODELS.videoVae,
                audio_vae: MODELS.audioVae,
                start_from: "input latent",
                sampler: "euler",
                steps: 3,
                denoise: 0.2,
                seed,
                video_shift: 12,
                prompt: ["3", 0],
                vram_budget: "auto",
                lora_stack: ["7", 0],
                vae_tileshare: false,
                force_single_pass: false,
                attention_mode: "spark",
                scheduler: "default",
                audio_shift: 3,
                custom_vram_budget: "",
                live_preview: false,
            },
        };
        if (mode === "frames") {
            workflow[SECOND_SAMPLER].inputs.first_frame = ["77", 0];
            workflow["96"] = {
                class_type: "ComfyMathExpression",
                inputs: { expression: "a * 2", "values.a": ["78", 0] },
            };
            workflow["97"] = {
                class_type: "ComfyMathExpression",
                inputs: { expression: "a * 2", "values.a": ["78", 1] },
            };
            workflow["9"].inputs.width = ["96", 1];
            workflow["9"].inputs.height = ["97", 1];
        }
        if (isReference) {
            Object.assign(workflow[SECOND_SAMPLER].inputs, {
                preview_interval: 1,
                preview_size: 256,
                preview_frames: 1,
                preview_fps: 12,
                preview_decoder: "Latent2RGB",
            });
        }
        workflow[VIDEO_COMBINE].inputs.images = [SECOND_SAMPLER, 2];
        workflow[VIDEO_COMBINE].inputs.audio = [firstSampler, 1];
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

    async function submitWorkflow(root: string, workflow: Workflow, utils: any) {
        let response: any;
        try {
            response = await utils.request({
                method: "post",
                url: `${root}/prompt`,
                headers: { "content-type": "application/json" },
                data: {
                    prompt: workflow,
                    client_id: typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
                        ? crypto.randomUUID()
                        : `infinite-canvas-${Date.now()}`,
                },
                timeout: 60000,
            });
        } catch (error) {
            throw new Error(`提交 ComfyUI 工作流失败：${errorMessage(error)}`);
        }
        const validation = nodeErrors(response);
        if (validation) throw new Error(`ComfyUI 工作流校验失败：${validation}`);
        if (!response?.prompt_id) throw new Error("ComfyUI 没有返回任务 ID");
        return `${Date.now()}:${response.prompt_id}`;
    }

    return async function main(params: any) {
        const { model, prompt, images = [], videos = [], audios = [], options = {}, taskId, utils } = params;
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
        const twoPass = pass === "second" || pass === "two-pass" || pass === "2" || /二采|two.?pass|2.?pass/i.test(String(model || ""));
        const workflow = clone(workflowSet[mode]);
        const seed = randomSeed();
        const seconds = Math.min(120, Math.max(1, Number(options.seconds) || (mode === "frames" ? 15 : 10)));
        workflow["3"].inputs.value = promptText;
        workflow["51"].inputs.value = seconds;
        workflow[FIRST_SAMPLER[mode]].inputs.seed = seed;
        if (twoPass) addSecondPass(workflow, mode, seed);

        if (mode === "text" || mode === "reference") {
            const fallback = mode === "text" ? { width: 960, height: 544 } : { width: 1280, height: 704 };
            const target = parseSize(options.size) || fallback;
            const width = snap32(target.width);
            const height = snap32(target.height);
            if (twoPass) {
                workflow["5"].inputs.width = Math.max(192, Math.round(width * 0.675 / 32) * 32);
                workflow["5"].inputs.height = Math.max(192, Math.round(height * 0.675 / 32) * 32);
                workflow["9"].inputs.width = width;
                workflow["9"].inputs.height = height;
            } else {
                workflow["5"].inputs.width = width;
                workflow["5"].inputs.height = height;
            }
        }

        if (mode === "frames") {
            const uploaded = [];
            for (let index = 0; index < Math.min(2, images.length); index += 1) {
                uploaded.push(await uploadReference(root, utils, images[index], "image", index));
            }
            workflow["1"].inputs.image = fileValue(uploaded[0]);
            if (uploaded[1]) {
                workflow["82"] = { class_type: "LoadImage", inputs: { image: fileValue(uploaded[1]) } };
                workflow["83"] = {
                    class_type: "ImageScaleToTotalPixels",
                    inputs: { image: ["82", 0], upscale_method: "area", megapixels: 1, resolution_steps: 1 },
                };
                workflow[FIRST_SAMPLER.frames].inputs.last_frame = ["83", 0];
                if (twoPass) workflow[SECOND_SAMPLER].inputs.last_frame = ["83", 0];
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
            const samplers = [workflow[FIRST_SAMPLER.reference]];
            if (twoPass) samplers.push(workflow[SECOND_SAMPLER]);
            for (const sampler of samplers) {
                referenceImages.forEach((link, index) => { sampler.inputs[`reference_images.ref_image_${index}`] = link; });
                if (referenceVideo) sampler.inputs.reference_video = referenceVideo;
                referenceAudios.forEach((link, index) => {
                    sampler.inputs[index === 0 ? "reference_audio" : `additional_reference_audio.audio_${index - 1}`] = link;
                });
            }
        }

        return { id: await submitWorkflow(root, workflow, utils) };
    };
}

const source = `const __name = (value) => value;\nconst WORKFLOWS = ${JSON.stringify(workflows)};\nconst main = (${createMain.toString()})(WORKFLOWS);`;

export const telaCallScript = {
    name: "Tela-H3 视频工作流",
    description: "Tela-H3 节点调用本地 ComfyUI-Mie-Tela：支持文生视频、首尾帧图生视频和参考生视频，可选择一采或二采放大。",
    capability: "video" as const,
    source,
};
