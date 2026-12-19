# H3 Image Tela

将本机 ComfyUI-Mie-Tela 的 **Tela H3 Image** 两套工作流接入无限画布图片节点：

- **文生图**：使用 `MieTelaImage` 直接根据提示词生成图片。
- **图片编辑**：上传当前图片或连接的参考图到 ComfyUI，在 `MieTelaImage` 的 `reference_images` 上按顺序连接，并在提示词中用 `<Picture 1>`（也支持“图片1”）指代参考图。

## 使用方式

1. 启用插件后，在画布创建菜单的图片节点中新增 **H3 Image Tela**。
2. 模型默认注册到 `ComfyUI（本地工作流）→ H3 Image Tela 工作流 → H3 Image Tela`，服务地址为 `http://127.0.0.1:8188`。
3. 在图像设置中选择工作流模式：
   - **自动**：没有参考图时走文生图，有参考图（含当前节点已经生成的图片）时走图片编辑。
   - **文生图**：始终生成新图片，忽略参考图。
   - **图片编辑**：必须至少有 1 张参考图。
4. 质量档位映射到 `MieTelaImage.steps`：自动为 `0`（模型原生调度），低 12 步、中 20 步、高 30 步、极高 40 步、最高 50 步。
5. 宽高会自动对齐到 32 的倍数（H3 节点要求）；未明确指定尺寸时默认 `2048×2048`。

## 所需模型

插件按官方工作流填写以下模型名，请确保 ComfyUI 的模型目录中存在对应文件：

- `diffusion_models/minimax_h3_image_pruned_int8_convrot.safetensors`
- `text_encoders/MiniMax-H3/qwen3vl_32b_minimax_h3_int8_convrot.safetensors`
- `vae/minimax_h3_image_vae_fp16.safetensors`
- `vae/MiniMax-H3/minimax_h3_video_vae_int8_convrot.safetensors`（仅图片编辑使用）

## 取消任务

在画布点击停止时，插件会依次尝试 ComfyUI 的 `/api/jobs/{prompt_id}/cancel`、`/queue` 删除和 `/interrupt` 来终止后端任务。
