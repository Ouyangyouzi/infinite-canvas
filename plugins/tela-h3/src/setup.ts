import type { PluginContext } from "@infinite-canvas/plugin-sdk";

const COMFYUI = {
    channelId: "comfyui-local",
    channelName: "ComfyUI（本地工作流）",
    baseUrl: "http://127.0.0.1:8188",
    groupId: "comfyui-tela-h3",
    groupName: "Tela-H3 工作流",
    apiKey: "comfyui",
};

export async function setup(ctx: PluginContext) {
    await ctx.models.registerModel({
        ...COMFYUI,
        model: "Tela-H3",
        aliases: ["Tela-H3（一采）", "Tela-H3（二采放大）", "Tela-H3（Pika 4+2原生放大）"],
        capability: "video",
        scriptId: "tela-h3:video",
    });
}
