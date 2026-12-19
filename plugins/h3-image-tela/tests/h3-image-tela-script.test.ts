import assert from "node:assert/strict";
import test from "node:test";
import { h3ImageTelaCallScript } from "../src/callScripts/h3-image-tela";

type Main = (params: Record<string, unknown>) => Promise<string[]>;

function loadMain(): Main {
    return new Function(`${h3ImageTelaCallScript.source}\nreturn main;`)() as Main;
}

function mockUtils(options: { signal?: AbortSignal } = {}) {
    const requests: Array<Record<string, any>> = [];
    let uploads = 0;
    const utils = {
        async toBlob(source: string) {
            const type = source.endsWith(".jpg") ? "image/jpeg" : "image/png";
            return new Blob([source], { type });
        },
        async toDataUrl(blob: Blob) {
            return `data:${blob.type};base64,AAAA`;
        },
        async request(config: Record<string, any>) {
            requests.push(config);
            if (config.url.endsWith("/system_stats")) return { system: {} };
            if (config.url.endsWith("/upload/image")) {
                uploads += 1;
                const file = config.data.get("image") as File;
                return { name: `${uploads}-${file.name}`, subfolder: "", type: "input" };
            }
            if (config.url.endsWith("/prompt")) return { prompt_id: "job-42" };
            if (config.url.includes("/history/")) {
                const promptId = decodeURIComponent(config.url.split("/").pop() || "");
                return {
                    [promptId]: {
                        status: { status_str: "success", completed: true },
                        outputs: {
                            "2": {
                                images: [{ filename: "H3_Image_00001_.png", subfolder: "Tela", type: "output" }],
                            },
                        },
                    },
                };
            }
            if (config.url.includes("/view?")) return new Blob(["png"], { type: "image/png" });
            if (config.url.endsWith("/queue")) return {};
            if (config.url.includes("/api/jobs/") && config.url.endsWith("/cancel")) return {};
            throw new Error(`unexpected request ${config.url}`);
        },
        async poll(request: () => Promise<any>, extract: (value: any) => any) {
            const value = await request();
            if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
            return extract(value);
        },
        async sleep() {},
    };
    return { requests, utils };
}

function promptFrom(requests: Array<Record<string, any>>) {
    return requests.find((request) => request.url.endsWith("/prompt"))!.data.prompt as Record<string, any>;
}

test("文生图使用官方 H3 Image 参数并返回单张图片", async () => {
    const { requests, utils } = mockUtils();
    const result = await loadMain()({
        model: "H3 Image Tela",
        prompt: "一只坐在窗台上的猫",
        images: [],
        options: { workflow: "text", size: "1000x700", quality: "auto" },
        baseUrl: "http://127.0.0.1:8188",
        modelTaskId: "task-1",
        utils,
    });
    assert.equal(result.length, 1);
    assert.match(result[0], /^data:image\/png;base64,/);
    const workflow = promptFrom(requests);
    assert.equal(workflow["1"].class_type, "MieTelaImage");
    assert.equal(workflow["1"].inputs.checkpoint, "minimax_h3_image_pruned_int8_convrot.safetensors");
    assert.equal(workflow["1"].inputs.text_encoder, "MiniMax-H3\\qwen3vl_32b_minimax_h3_int8_convrot.safetensors");
    assert.equal(workflow["1"].inputs.image_vae, "minimax_h3_image_vae_fp16.safetensors");
    assert.equal(workflow["1"].inputs.video_vae, "auto");
    assert.equal(workflow["1"].inputs.prompt, "一只坐在窗台上的猫");
    assert.equal(workflow["1"].inputs.width, 992);
    assert.equal(workflow["1"].inputs.height, 704);
    assert.equal(workflow["1"].inputs.width % 32, 0);
    assert.equal(workflow["1"].inputs.height % 32, 0);
    assert.equal(workflow["1"].inputs.steps, 0);
    assert.equal(workflow["2"].class_type, "SaveImage");
    assert.equal(workflow["2"].inputs.filename_prefix, "Tela/H3_Image");
    assert.equal(Object.values(workflow).some((node: any) => node.class_type === "LoadImage"), false);
    assert.equal(requests.filter((request) => request.url.endsWith("/upload/image")).length, 0);
});

test("自动模式在存在参考图时走图片编辑并上传参考图", async () => {
    const { requests, utils } = mockUtils();
    await loadMain()({
        prompt: "参考图片编号：图片1。请按这些编号理解提示词中的图片引用。\n\n把图片1里的茶壶改成亮红色",
        images: ["blob:first"],
        options: { workflow: "auto", size: "1024x1024", quality: "high" },
        baseUrl: "http://127.0.0.1:8188",
        modelTaskId: "task-2",
        utils,
    });
    assert.equal(requests.filter((request) => request.url.endsWith("/upload/image")).length, 1);
    const workflow = promptFrom(requests);
    assert.equal(workflow["9001"].class_type, "LoadImage");
    assert.match(workflow["9001"].inputs.image, /^1-canvas-h3-image-.*\.png$/);
    assert.deepEqual(workflow["1"].inputs["reference_images.ref_image_0"], ["9001", 0]);
    assert.equal(workflow["1"].inputs.video_vae, "MiniMax-H3\\minimax_h3_video_vae_int8_convrot.safetensors");
    assert.equal(workflow["1"].inputs.steps, 30);
    assert.match(workflow["1"].inputs.prompt, /<Picture 1>/);
    assert.equal(workflow["1"].inputs.prompt.includes("图片1"), false);
    assert.equal(workflow["2"].inputs.filename_prefix, "Tela/H3_Image_Edit");
});

test("明确选择文生图时忽略参考图并清理自动参考前缀", async () => {
    const { requests, utils } = mockUtils();
    await loadMain()({
        prompt: "参考图片编号：图片1。请按这些编号理解提示词中的图片引用。\n\n画一只猫",
        images: ["blob:first"],
        options: { workflow: "text", size: "512x512", quality: "low" },
        baseUrl: "http://127.0.0.1:8188",
        modelTaskId: "task-3",
        utils,
    });
    assert.equal(requests.filter((request) => request.url.endsWith("/upload/image")).length, 0);
    const workflow = promptFrom(requests);
    assert.equal(workflow["1"].inputs.prompt, "画一只猫");
    assert.equal(workflow["1"].inputs.steps, 12);
    assert.equal(workflow["1"].inputs.video_vae, "auto");
    assert.equal(Object.keys(workflow["1"].inputs).some((key) => key.startsWith("reference_images")), false);
    assert.equal(workflow["2"].inputs.filename_prefix, "Tela/H3_Image");
});

test("图片编辑模式支持多张参考图和尺寸对齐", async () => {
    const { requests, utils } = mockUtils();
    await loadMain()({
        prompt: "结合 <Picture 1> 和 <Picture 2> 生成合影",
        images: ["blob:a", "blob:b.jpg"],
        options: { workflow: "edit", size: "33x70", quality: "max" },
        baseUrl: "http://127.0.0.1:8188",
        modelTaskId: "task-4",
        utils,
    });
    assert.equal(requests.filter((request) => request.url.endsWith("/upload/image")).length, 2);
    const workflow = promptFrom(requests);
    assert.equal(workflow["1"].inputs.width, 32);
    assert.equal(workflow["1"].inputs.height, 64);
    assert.equal(workflow["1"].inputs.steps, 50);
    assert.deepEqual(workflow["1"].inputs["reference_images.ref_image_0"], ["9001", 0]);
    assert.deepEqual(workflow["1"].inputs["reference_images.ref_image_1"], ["9002", 0]);
    assert.notEqual(workflow["9001"].inputs.image, workflow["9002"].inputs.image);
});

test("图片编辑模式没有参考图时给出明确错误", async () => {
    const { utils } = mockUtils();
    await assert.rejects(
        loadMain()({
            prompt: "把背景换成海滩",
            images: [],
            options: { workflow: "edit" },
            baseUrl: "http://127.0.0.1:8188",
            modelTaskId: "task-5",
            utils,
        }),
        /至少需要 1 张参考图/,
    );
});

test("取消时通知 ComfyUI 取消对应任务", async () => {
    const controller = new AbortController();
    const { requests, utils } = mockUtils({ signal: controller.signal });
    const promise = loadMain()({
        prompt: "一只猫",
        images: [],
        options: { workflow: "text" },
        baseUrl: "http://127.0.0.1:8188",
        modelTaskId: "task-6",
        signal: controller.signal,
        utils,
    });
    controller.abort();
    await assert.rejects(promise);
    assert.ok(requests.some((request) => request.url.endsWith("/api/jobs/job-42/cancel")));
});
