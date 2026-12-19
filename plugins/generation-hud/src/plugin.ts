import { definePlugin } from "@infinite-canvas/plugin-sdk";
import { setupGenerationHud } from "./hub";
import css from "./style.css?inline";

export default definePlugin({
    css,
    setup: setupGenerationHud,
});
