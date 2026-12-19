import type { PluginContext } from "@infinite-canvas/plugin-sdk";

const COMFYUI = {
    channelId: "comfyui-local",
    channelName: "ComfyUI（本地工作流）",
    baseUrl: "http://127.0.0.1:8188",
    groupId: "comfyui-h3-image-tela",
    groupName: "H3 Image Tela 工作流",
    apiKey: "comfyui",
};

export async function setup(ctx: PluginContext) {
    await ctx.models.registerModel({
        ...COMFYUI,
        model: "H3 Image Tela",
        capability: "image",
        scriptId: "h3-image-tela:image",
    });
}
