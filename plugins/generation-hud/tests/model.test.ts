import assert from "node:assert/strict";
import test from "node:test";
import { formatGenerationDuration, mediaKindOf } from "../src/model";

test("生成耗时按秒、分、小时显示", () => {
    assert.equal(formatGenerationDuration(360), "0.4s");
    assert.equal(formatGenerationDuration(9_400), "9.4s");
    assert.equal(formatGenerationDuration(69_000), "1m 09s");
    assert.equal(formatGenerationDuration(3_661_000), "1h 01m");
});

test("识别内置与插件图片视频节点", () => {
    assert.equal(mediaKindOf({ type: "image", metadata: {} }), "image");
    assert.equal(mediaKindOf({ type: "video", metadata: {} }), "video");
    assert.equal(mediaKindOf({ type: "moss:image-node", metadata: {} }), "image");
    assert.equal(mediaKindOf({ type: "tela-h3:video-node", metadata: {} }), "video");
    assert.equal(mediaKindOf({ type: "text", metadata: {} }), undefined);
});
