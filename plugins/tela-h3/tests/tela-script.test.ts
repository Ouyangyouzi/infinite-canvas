import assert from "node:assert/strict";
import test from "node:test";
import { telaCallScript } from "../src/callScripts/tela";

type Main = (params: Record<string, unknown>) => Promise<any>;

function loadMain(): Main {
    return new Function(`${telaCallScript.source}\nreturn main;`)() as Main;
}

function mockUtils(history?: (promptId: string) => Record<string, unknown> | null) {
    const requests: Array<Record<string, any>> = [];
    let uploads = 0;
    const utils = {
        async toBlob(source: string) {
            const type = source.endsWith(".mp4") ? "video/mp4" : source.endsWith(".wav") ? "audio/wav" : "image/png";
            return new Blob([source], { type });
        },
        async request(config: Record<string, any>) {
            requests.push(config);
            if (config.url.endsWith("/upload/image")) {
                uploads += 1;
                const file = config.data.get("image") as File;
                return { name: `${uploads}-${file.name}`, subfolder: "", type: "input" };
            }
            if (config.url.endsWith("/prompt")) return { prompt_id: "job-42" };
            if (config.url.includes("/history/")) {
                const promptId = decodeURIComponent(config.url.split("/").pop());
                return { [promptId]: history?.(promptId) ?? null };
            }
            if (config.url.includes("/view?")) return new Blob(["mp4"], { type: "video/mp4" });
            if (config.url.endsWith("/queue")) return { queue_running: [], queue_pending: [] };
            throw new Error(`unexpected request ${config.url}`);
        },
        async sleep() {},
    };
    return { requests, utils };
}

function promptFrom(requests: Array<Record<string, any>>) {
    return requests.find((request) => request.url.endsWith("/prompt"))!.data.prompt as Record<string, any>;
}

test("文生视频一采直接使用 FL2VA 单阶段工作流", async () => {
    const { requests, utils } = mockUtils();
    const main = loadMain();
    const result = await main({
        model: "Tela-H3",
        prompt: "一只墨色小猫",
        images: [],
        videos: [],
        audios: [],
        options: { mode: "frames", pass: "first", seconds: 5, size: "1280x704" },
        baseUrl: "http://127.0.0.1:8188",
        utils,
    });
    assert.ok(result.id.endsWith(":job-42"));
    const workflow = promptFrom(requests);
    assert.equal(workflow["68"].class_type, "MieTelaFL2VASampler");
    assert.equal(workflow["70"], undefined);
    assert.equal(workflow["3"].inputs.value, "一只墨色小猫");
    assert.equal(workflow["51"].inputs.value, 5);
    assert.equal(workflow["5"].inputs.width, 1280);
    assert.equal(workflow["5"].inputs.height, 704);
    assert.deepEqual(workflow["46"].inputs.images, ["68", 2]);
    assert.deepEqual(workflow["46"].inputs.audio, ["68", 1]);
    assert.equal(workflow["46"].class_type, "CreateVideo");
    assert.equal(workflow["47"].class_type, "SaveVideo");
    assert.deepEqual(workflow["47"].inputs.video, ["46", 0]);
    assert.equal(Object.values(workflow).some((node: any) => node.class_type === "VHS_VideoCombine"), false);
});

test("文生视频二采会补齐 AV Latent 放大和 TaoMate 细化阶段", async () => {
    const { requests, utils } = mockUtils();
    const main = loadMain();
    await main({
        model: "Tela-H3",
        prompt: "月下屋顶打拳",
        images: [],
        videos: [],
        audios: [],
        options: { mode: "frames", pass: "second", seconds: 10, size: "1280x704" },
        baseUrl: "http://127.0.0.1:8188",
        utils,
    });
    const workflow = promptFrom(requests);
    assert.equal(workflow["5"].inputs.width, 864);
    assert.equal(workflow["5"].inputs.height, 480);
    assert.equal(workflow["9"].inputs.width, 1280);
    assert.equal(workflow["9"].inputs.height, 704);
    assert.deepEqual(workflow["9"].inputs.samples, ["68", 3]);
    assert.equal(workflow["7"].inputs.lora, "MiniMax-H3\\TaoMate-H3-3step-ComfyUI.safetensors");
    assert.equal(workflow["70"].inputs.start_from, "input latent");
    assert.equal(workflow["70"].inputs.seed, workflow["68"].inputs.seed);
    assert.deepEqual(workflow["46"].inputs.images, ["70", 2]);
    assert.deepEqual(workflow["46"].inputs.audio, ["68", 1]);
});

test("图生视频支持首尾帧和一采、二采", async () => {
    const { requests, utils } = mockUtils();
    const main = loadMain();
    await main({
        model: "Tela-H3",
        prompt: "角色转头",
        images: ["first.png", "last.png"],
        videos: [],
        audios: [],
        options: { mode: "frames", pass: "second", seconds: 8, size: "544x960" },
        baseUrl: "http://127.0.0.1:8188",
        utils,
    });
    const workflow = promptFrom(requests);
    assert.equal(requests.filter((request) => request.url.endsWith("/upload/image")).length, 2);
    assert.match(workflow["1"].inputs.image, /canvas-image-.*\.png$/);
    assert.match(workflow["82"].inputs.image, /canvas-image-.*\.png$/);
    assert.notEqual(workflow["1"].inputs.image, workflow["82"].inputs.image);
    assert.deepEqual(workflow["69"].inputs.first_frame, ["77", 0]);
    assert.deepEqual(workflow["69"].inputs.last_frame, ["83", 0]);
    assert.deepEqual(workflow["70"].inputs.first_frame, ["77", 0]);
    assert.deepEqual(workflow["70"].inputs.last_frame, ["83", 0]);
    assert.deepEqual(workflow["9"].inputs.width, ["96", 1]);
    assert.deepEqual(workflow["9"].inputs.height, ["97", 1]);
    assert.deepEqual(workflow["46"].inputs.images, ["70", 2]);
    assert.deepEqual(workflow["46"].inputs.audio, ["69", 1]);
});

test("参考生视频二采动态上传图片、视频、音频并同时送入两阶段", async () => {
    const { requests, utils } = mockUtils();
    const main = loadMain();
    await main({
        model: "Tela-H3",
        prompt: "三位角色在教室对话",
        images: ["cat.png", "lamb.png", "grandpa.png"],
        videos: ["guide.mp4"],
        audios: ["cat.wav", "lamb.wav", "grandpa.wav"],
        options: { mode: "reference", pass: "second", seconds: 10, size: "1280x704" },
        baseUrl: "http://127.0.0.1:8188",
        utils,
    });
    const workflow = promptFrom(requests);
    assert.equal(requests.filter((request) => request.url.endsWith("/upload/image")).length, 7);
    for (const samplerId of ["57", "70"]) {
        const inputs = workflow[samplerId].inputs;
        assert.deepEqual(inputs["reference_images.ref_image_0"], ["9301", 0]);
        assert.deepEqual(inputs["reference_images.ref_image_1"], ["9302", 0]);
        assert.deepEqual(inputs["reference_images.ref_image_2"], ["9303", 0]);
        assert.deepEqual(inputs.reference_video, ["9304", 0]);
        assert.deepEqual(inputs.reference_audio, ["9305", 0]);
        assert.deepEqual(inputs["additional_reference_audio.audio_0"], ["9306", 0]);
        assert.deepEqual(inputs["additional_reference_audio.audio_1"], ["9307", 0]);
        assert.equal(inputs.seed, workflow["57"].inputs.seed);
    }
    assert.equal(workflow["5"].inputs.width, 864);
    assert.equal(workflow["5"].inputs.height, 480);
    assert.equal(workflow["9"].inputs.width, 1280);
    assert.equal(workflow["9"].inputs.height, 704);
    assert.deepEqual(workflow["46"].inputs.images, ["70", 2]);
    assert.deepEqual(workflow["46"].inputs.audio, ["57", 1]);
});

test("参考生视频一采跳过高清细化和放大阶段", async () => {
    const { requests, utils } = mockUtils();
    const main = loadMain();
    await main({
        model: "Tela-H3",
        prompt: "角色参考",
        images: ["cat.png"],
        videos: [],
        audios: [],
        options: { mode: "reference", pass: "first", seconds: 6, size: "1280x704" },
        baseUrl: "http://127.0.0.1:8188",
        utils,
    });
    const workflow = promptFrom(requests);
    assert.equal(workflow["70"], undefined);
    assert.equal(workflow["5"].inputs.width, 1280);
    assert.equal(workflow["5"].inputs.height, 704);
    assert.deepEqual(workflow["46"].inputs.images, ["57", 2]);
    assert.deepEqual(workflow["46"].inputs.audio, ["57", 1]);
});

test("连接参考视频时即使保持首尾帧设置也会自动使用参考工作流", async () => {
    const { requests, utils } = mockUtils();
    const main = loadMain();
    await main({
        model: "Tela-H3",
        prompt: "跟随参考视频运镜",
        images: ["cat.png"],
        videos: ["guide.mp4"],
        audios: [],
        options: { mode: "frames", pass: "first", seconds: 6, size: "1280x704" },
        baseUrl: "http://127.0.0.1:8188",
        utils,
    });
    const workflow = promptFrom(requests);
    assert.equal(workflow["57"].class_type, "MieTelaRef2VASampler");
    assert.equal(workflow["68"], undefined);
    assert.equal(workflow["9302"].class_type, "LoadVideo");
    assert.deepEqual(workflow["57"].inputs.reference_video, ["9302", 0]);
});

test("任务查询会下载 ComfyUI 输出视频", async () => {
    const history = {
        status: { status_str: "success", completed: true },
        outputs: {
            "46": {
                gifs: [{ filename: "tela/fl2va_00001.mp4", subfolder: "tela", type: "output", format: "video/h264-mp4" }],
            },
        },
    };
    const { requests, utils } = mockUtils(() => history);
    const main = loadMain();
    const result = await main({
        baseUrl: "http://127.0.0.1:8188",
        taskId: `${Date.now()}:job-42`,
        utils,
    });
    assert.equal(result.status, "completed");
    assert.equal(result.result.mimeType, "video/mp4");
    const view = requests.find((request) => request.url.includes("/view?"));
    assert.ok(view);
    assert.match(view.url, /filename=tela%2Ffl2va_00001\.mp4/);
});

test("任务查询只下载最终 SaveVideo 视频，忽略中间视频和图片", async () => {
    const history = {
        status: { status_str: "success", completed: true },
        outputs: {
            "7": {
                images: [{ filename: "tela/first-pass.mp4", subfolder: "tela", type: "output", animated: true }],
            },
            "46": {
                images: [{ filename: "tela/final-preview.png", subfolder: "tela", type: "output" }],
            },
            "47": {
                videos: [{ filename: "tela/final_00001.mp4", subfolder: "tela", type: "output" }],
            },
        },
    };
    const { requests, utils } = mockUtils(() => history);
    const result = await loadMain()({
        baseUrl: "http://127.0.0.1:8188",
        taskId: `${Date.now()}:job-42`,
        utils,
    });
    assert.equal(result.status, "completed");
    const views = requests.filter((request) => request.url.includes("/view?"));
    assert.equal(views.length, 1);
    assert.match(views[0].url, /filename=tela%2Ffinal_00001\.mp4/);
});
