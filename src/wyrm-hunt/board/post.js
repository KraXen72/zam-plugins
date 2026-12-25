// Board methods for the effects over the whole picture (mixed into Board.prototype by board3d.js): smooth edges, the
// glow of fire and eyes, the vignette and the tones. They are one pass over the screen, after those of the glow.

import * as THREE from "three";
import { BloomEffect, EffectComposer, EffectPass, FXAAEffect, MipmapBlurPass, RenderPass, ToneMappingEffect, ToneMappingMode, VignetteEffect } from "postprocessing";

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
 * The blur of the library's bloom, whose first step also picks out what is bright, and goes straight to a quarter of the
 * board's resolution. The library does that in two passes of their own, one of them over the whole screen.
 */
class BrightBlur extends MipmapBlurPass {
    constructor({ threshold, smoothing, levels, radius }) {
        super();
        this.levels = levels;
        this.radius = radius;
        this.bright = new THREE.ShaderMaterial({
            uniforms: { inputBuffer: { value: null }, texel: { value: new THREE.Vector2() } },
            vertexShader: "varying vec2 vUv; void main() { vUv = 0.5 + 0.5 * position.xy; gl_Position = vec4( position.xy, 1.0, 1.0 ); }",
            // each look at the picture takes in four of its pixels: all sixteen under this one
            fragmentShader: `
uniform sampler2D inputBuffer;
uniform vec2 texel;
varying vec2 vUv;
vec3 brightAt( vec2 aside ) {
	vec3 colour = texture2D( inputBuffer, vUv + aside * texel ).rgb;
	return colour * smoothstep( ${threshold.toFixed(2)}, ${(threshold + smoothing).toFixed(2)}, dot( colour, vec3( 0.2126, 0.7152, 0.0722 ) ) );
}
void main() {
	gl_FragColor = vec4( 0.25 * ( brightAt( vec2( - 1.0 ) ) + brightAt( vec2( 1.0, - 1.0 ) ) + brightAt( vec2( - 1.0, 1.0 ) ) + brightAt( vec2( 1.0 ) ) ), 1.0 );
}`,
            blending: THREE.NoBlending,
            depthTest: false,
            depthWrite: false,
            toneMapped: false,
        });
    }

    render(renderer, inputBuffer) {
        const { downsamplingMipmaps: down, upsamplingMipmaps: up, downsamplingMaterial, upsamplingMaterial } = this;
        const draw = (material, to) => {
            this.fullscreenMaterial = material;
            renderer.setRenderTarget(to);
            renderer.render(this.scene, this.camera);
        };
        const { inputBuffer: picture, texel } = this.bright.uniforms;
        picture.value = inputBuffer.texture;
        texel.value.set(1 / inputBuffer.width, 1 / inputBuffer.height);
        draw(this.bright, down[0]);
        for (let i = 1; i < down.length; i++) {
            downsamplingMaterial.setSize(down[i - 1].width, down[i - 1].height);
            downsamplingMaterial.inputBuffer = down[i - 1].texture;
            draw(downsamplingMaterial, down[i]);
        }
        let last = down.at(-1);
        for (let i = up.length - 1; i >= 0; i--) {
            upsamplingMaterial.setSize(last.width, last.height);
            upsamplingMaterial.inputBuffer = last.texture;
            upsamplingMaterial.supportBuffer = down[i].texture;
            draw(upsamplingMaterial, up[i]);
            last = up[i];
        }
    }
}

/** The library's bloom with a BrightBlur. */
class SmallBloom extends BloomEffect {
    constructor({ intensity, luminanceThreshold: threshold, luminanceSmoothing: smoothing, levels }) {
        super({ intensity, levels: 1 });
        this.luminancePass.enabled = false;
        const { radius } = this.mipmapBlurPass;
        this.mipmapBlurPass.dispose();
        this.mipmapBlurPass = new BrightBlur({ threshold, smoothing, levels, radius });
        this.uniforms.get("map").value = this.mipmapBlurPass.texture;
    }

    setSize(width, height) {
        // its largest buffer is half as large as this
        this.mipmapBlurPass.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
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
                new SmallBloom({ intensity: 0.8, luminanceThreshold: 0.75, luminanceSmoothing: 0.25, levels: 4 }),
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
