# Dragon model

`dragon.glb` is made by `sculpt.mjs`; do not edit it by hand. Change the sculpt and run `pnpm sculpt:wyrm-hunt`, then `pnpm build:wyrm-hunt`, `pnpm anim:wyrm-hunt record`, `pnpm flat:wyrm-hunt` and the build again.

| File | Contents |
| --- | --- |
| `sculpt.mjs` | The dragon: its body, head, spikes, plates, scars and torn wings, their colours, and which bones move them. |
| `field.mjs` | The sculpting tools: soft shapes that melt into each other, and the mesher that turns them into triangles. |
| `skeleton.json` | The bones in the pose the dragon is sculpted in. The clips in `../anim/` pose these bones, so their names and places must stay. |

The skeleton comes from [Dragon Rigged](https://poly.pizza/m/WIOTISRjeX) by na3ee1, licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). The model on it is our own. Its scaled hide, back plates and belly scutes were inspired by [dragon low poly](https://sketchfab.com/3d-models/dragon-low-poly-61fc5aab46ab48d49c466343d672cfd9) by PeterB3d; nothing of that model is used.
