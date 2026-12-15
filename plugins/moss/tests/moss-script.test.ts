import assert from "node:assert/strict";
import test from "node:test";
import { mossCallScript } from "../src/callScripts/moss";

type Main = (params: Record<string, unknown>) => Promise<any>;

function loadMain(): Main {
    return new Function(`${mossCallScript.source}\nreturn main;`)() as Main;
}

function mockUtils() {
    const requests: Array<Record<string, any>> = [];
    let uploads = 0;
    const utils = {
        async toBlob(source: string) {
            return new Blob([source], { type: "image/png" });
        },
        async toDataUrl(blob: Blob) {
            return `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`;
        },
        async poll(request: () => Promise<any>, extract: (value: any) => any) {
            const value = await request();
            const result = extract(value);
            if (result === null || result === undefined || result === false) throw new Error("mock poll did not complete");
            return result;
        },
        async request(config: Record<string, any>) {
            requests.push(config);
            if (config.url.endsWith("/system_stats")) return {};
            if (config.url.endsWith("/upload/image")) {
                uploads += 1;
                const file = config.data.get("image") as File;
                return { name: `${uploads}-${file.name}`, subfolder: "", type: "input" };
            }
            if (config.url.endsWith("/prompt")) return { prompt_id: "job-1" };
            if (config.url.includes("/history/")) {
                return { "job-1": { status: { completed: true, status_str: "success" }, outputs: { "9": { images: [{ filename: "moss-00001.png", subfolder: "", type: "output" }] } } } };
            }
            if (config.url.includes("/view?")) return new Blob(["png"], { type: "image/png" });
            throw new Error(`unexpected request ${config.url}`);
        },
    };
    return { requests, utils, uploadCount: () => uploads };
}

function promptFrom(requests: Array<Record<string, any>>) {
    return requests.find((request) => request.url.endsWith("/prompt"))!.data.prompt as Record<string, any>;
}

function promptNode(workflow: Record<string, any>, predicate: (node: any) => boolean) {
    return Object.values(workflow).find((node: any) => predicate(node));
}

test("自动模式无参考图使用 MOSS-Image SFT 文本生图", async () => {
    const { requests, utils } = mockUtils();
    const result = await loadMain()({
        prompt: "一张极简海报",
        images: [],
        options: { workflow: "auto", size: "1024x768", count: 1 },
        baseUrl: "http://127.0.0.1:8188",
        utils,
    });
    const workflow = promptFrom(requests);
    assert.deepEqual(result, ["data:image/png;base64,cG5n"]);
    assert.equal(promptNode(workflow, (node) => node.class_type === "UNETLoader").inputs.unet_name, "moss_image_sft_int8_convrot.safetensors");
    assert.equal(promptNode(workflow, (node) => node.class_type === "EmptyFlux2LatentImage").inputs.width, 1024);
    assert.equal(promptNode(workflow, (node) => node.class_type === "EmptyFlux2LatentImage").inputs.height, 768);
    assert.equal(promptNode(workflow, (node) => node.inputs.value === "一张极简海报").inputs.value, "一张极简海报");
});

test("自动模式有参考图使用 MOSS-Image 图片编辑", async () => {
    const { requests, utils, uploadCount } = mockUtils();
    await loadMain()({
        prompt: "把外套改成黑色",
        images: ["asset://images/ref-1"],
        options: { workflow: "auto", size: "1024x1024", count: 1, mask: "data:image/png;base64,bWFzaw==" },
        baseUrl: "http://127.0.0.1:8188",
        utils,
    });
    const workflow = promptFrom(requests);
    assert.equal(uploadCount(), 2);
    assert.match(workflow["8"].inputs.image, /^1-canvas-moss-edit-.*\.png$/);
    assert.equal(workflow["39"].inputs.prompt, "把外套改成黑色");
    assert.equal(promptNode(workflow, (node) => node.class_type === "UNETLoader").inputs.unet_name, "moss_image_sft_int8_convrot.safetensors");
    assert.equal(workflow["28"].class_type, "VAEEncode");
    assert.equal(workflow["moss_mask_to_mask"].inputs.channel, "red");
    assert.deepEqual(workflow["moss_noise_mask"].inputs.mask, ["moss_mask_to_mask", 0]);
    assert.deepEqual(workflow["37"].inputs.latent_image, ["moss_noise_mask", 0]);
});

test("颜色与深度控制上传参考图并使用 MoGe 深度图和 LoRA", async () => {
    const { requests, utils, uploadCount } = mockUtils();
    await loadMain()({
        prompt: "雨夜街道上的红色外套女子",
        images: ["asset://images/source"],
        options: { workflow: "color-depth", quality: "high", count: 2 },
        baseUrl: "http://127.0.0.1:8188",
        utils,
    });
    const workflow = promptFrom(requests);
    assert.equal(uploadCount(), 1);
    assert.match(workflow["55"].inputs.image, /^1-canvas-moss-edit-.*\.png$/);
    assert.equal(workflow["1"].inputs.unet_name, "moss_image_sft_int8_convrot.safetensors");
    assert.equal(workflow["49"].inputs.lora_name, "moss_image_color_depth_control.safetensors");
    assert.equal(workflow["49"].inputs.strength_model, 1);
    assert.equal(workflow["53"].class_type, "MOSSImageControl");
    assert.deepEqual(workflow["53"].inputs.depth_map, ["75", 0]);
    assert.equal(workflow["75"].inputs.output, "depth");
    assert.deepEqual(workflow["74"].inputs.image, ["77", 0]);
    assert.equal(workflow["54"].inputs.batch_size, 2);
    assert.equal(workflow["22"].inputs.steps, 40);
    assert.equal(workflow["20"].inputs.cfg, 3);
});

test("颜色与深度控制需要参考图", async () => {
    const { utils } = mockUtils();
    await assert.rejects(
        () => loadMain()({
            prompt: "雨夜街道",
            images: [],
            options: { workflow: "color-depth" },
            baseUrl: "http://127.0.0.1:8188",
            utils,
        }),
        /至少需要 1 张参考图片/,
    );
});

test("Base 文本生图使用 Base 权重", async () => {
    const { requests, utils } = mockUtils();
    await loadMain()({
        prompt: "黑白海报",
        images: [],
        options: { workflow: "base-text", size: "1024x1024", count: 1 },
        baseUrl: "http://127.0.0.1:8188",
        utils,
    });
    const workflow = promptFrom(requests);
    assert.equal(promptNode(workflow, (node) => node.class_type === "UNETLoader").inputs.unet_name, "moss_image_base_int8_convrot.safetensors");
});

test("已移除的工作流不再执行，旧节点回退文本生图", async () => {
    for (const workflowName of ["layout", "base-layout"]) {
        const { requests, utils } = mockUtils();
        await loadMain()({
            prompt: "城市夜景",
            images: ["asset://images/source"],
            options: { workflow: workflowName, size: "1024x1024", count: 1 },
            baseUrl: "http://127.0.0.1:8188",
            utils,
        });
        const workflow = promptFrom(requests);
        assert.equal(promptNode(workflow, (node) => node.class_type === "UNETLoader").inputs.unet_name, "moss_image_sft_int8_convrot.safetensors");
        assert.equal(workflow["moss_noise_mask"], undefined);
    }
});

test("ComfyUI 未启动时返回可识别的连接错误", async () => {
    const utils = {
        async request() {
            throw new Error("connect ECONNREFUSED 127.0.0.1:8188");
        },
    };
    await assert.rejects(
        () => loadMain()({
            prompt: "一张海报",
            images: [],
            options: { workflow: "text", size: "1024x1024", count: 1 },
            baseUrl: "http://127.0.0.1:8188",
            utils,
        }),
        /MODEL_NETWORK/,
    );
});

test("质量档位调整主生成采样器步数", async () => {
    for (const [quality, steps] of [["low", 15], ["medium", 25], ["high", 40], ["max", 50]] as const) {
        const { requests, utils } = mockUtils();
        await loadMain()({
            prompt: "测试海报",
            images: [],
            options: { workflow: "text", quality, size: "1024x1024", count: 1 },
            baseUrl: "http://127.0.0.1:8188",
            utils,
        });
        const workflow = promptFrom(requests);
        assert.equal(promptNode(workflow, (node) => node.class_type === "KSampler").inputs.steps, steps);
    }
});

test("自动质量保留工作流原始步数", async () => {
    const automatic = mockUtils();
    await loadMain()({
        prompt: "测试海报",
        images: [],
        options: { workflow: "text", quality: "auto", size: "1024x1024", count: 1 },
        baseUrl: "http://127.0.0.1:8188",
        utils: automatic.utils,
    });
    assert.equal(promptNode(promptFrom(automatic.requests), (node) => node.class_type === "KSampler").inputs.steps, 25);
});
