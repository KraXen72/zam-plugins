// Board methods for the effects over the whole picture (mixed into Board.prototype by board3d.js): smooth edges, the
// glow of fire and eyes, the vignette and the tones. They are one pass over the screen, after those of the glow.

import * as THREE from "three";
import { BloomEffect, EffectComposer, EffectPass, FXAAEffect, RenderPass, ToneMappingEffect, ToneMappingMode, VignetteEffect } from "postprocessing";

/** FXAA that can be off. Leaving it out of the effects' shader instead would mean another shader, whose compiling holds up a phone. */
class SwitchedFxaa extends FXAAEffect {
    constructor() {
        super();
        this.uniforms.set("smooths", new THREE.Uniform(true));
        const main = /void mainImage\([^)]*\)\s*\{/;
        const shader = this.getFragmentShader();
        if (!main.test(shader)) throw new Error("the library's FXAA has changed: update SwitchedFxaa");
        this.setFragmentShader("uniform bool smooths;\n" + shader.replace(main, (start) => start + "if(!smooths){outputColor=inputColor;return;}"));
    }

    set isOn(isOn) {
        this.uniforms.get("smooths").value = isOn;
    }

    get isOn() {
        return this.uniforms.get("smooths").value;
    }
}

/**
 * Bloom at half the board's resolution. The library's own resolutionScale does nothing with
 * mipmapBlur: its first pass, which picks out the bright pixels, covered the whole screen.
 */
class HalfBloom extends BloomEffect {
    setSize(width, height) {
        super.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
    }
}

export const postMethods = {
    /** Bloom makes fire and eyes glow, and a vignette pulls the eye to the board. */
    addPostprocessing() {
        const composer = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType });
        composer.addPass(new RenderPass(this.scene, this.camera));
        // FXAA smooths edges at about a third of SMAA's cost on integrated graphics. It comes
        // first in the one pass that does all effects: a pass of its own would write and read
        // the whole screen once more, which cost a 120 Hz laptop screen a sixth of its frame.
        this.fxaa = new SwitchedFxaa();
        composer.addPass(
            new EffectPass(
                this.camera,
                this.fxaa,
                new HalfBloom({ intensity: 0.8, luminanceThreshold: 0.75, luminanceSmoothing: 0.25, mipmapBlur: true, levels: 4 }),
                new VignetteEffect({ offset: 0.32, darkness: 0.6 }),
                new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }),
            ),
        );
        this.composer = composer;
        this.useFxaa();
    },

    /** FXAA costs about a fifth of a frame; at 1.75 device pixels per CSS pixel and above the edges are fine enough without it. */
    useFxaa() {
        this.fxaa.isOn = this.renderer.getPixelRatio() < 1.75;
    }
};
