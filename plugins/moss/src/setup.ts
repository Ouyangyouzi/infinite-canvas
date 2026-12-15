import type { PluginContext } from "@infinite-canvas/plugin-sdk";

const COMFYUI = {
    channelId: "comfyui-local",
    channelName: "ComfyUI（本地工作流）",
    baseUrl: "http://127.0.0.1:8188",
    groupId: "comfyui-moss",
    groupName: "MOSS 工作流",
    apiKey: "comfyui",
};

export async function setup(ctx: PluginContext) {
    await ctx.models.registerModel({
        ...COMFYUI,
        model: "MOSS",
        capability: "image",
        scriptId: "moss:image",
    });
}
