// Board methods for the weather of the valley (mixed into Board.prototype by board3d.js): wind in the trees
// and the grass, wisps of dust along the ground, a few embers, and what shows how the game stands (see
// tide.js). When the dragon is ahead the edges of the valley burn; when the dwarves are ahead the clouds
// break and sunlight falls through. The two never show together, and near a draw neither does.
//
// Its parts: weather-parts.js (wind, maps of the ground, what the valley's materials need to know),
// weather-specks.js (dust and embers), weather-fires.js (flames and smoke), weather-shafts.js (shafts of light).
// The valley's materials burn, glow and lie in the sun by the same uniforms, and light.js colours sky and mist.
//
// The graphics card moves all of it, from one clock and a few fixed numbers per wisp, ember and flame:
// the processor works none of them out, and nothing is allocated per frame. The weather has a clock and a chance
// of its own. The board's timers and sparks would keep the board at its full frame rate and make the computer
// player wait, and the test tools count on Math.random for the deal.
//
// There are 143 specks, of at most 150: 30 wisps, 52 embers, 47 flames and 14 smokes. Every part is one draw,
// and none while it shows nothing.
//
// Nothing burns, glows or shines on a playable hex, and dust lies thinner there: nothing may hide a figure or look like a mark.

import * as THREE from "three";
import { fireMap, makeFlames, makeSmoke } from "./weather-fires.js";
import { landMap, worldUniforms } from "./weather-parts.js";
import { makeShafts } from "./weather-shafts.js";
import { makeDust, makeEmbers } from "./weather-specks.js";

/** The parts of the weather. Each can be turned off by itself, and the game looks finished without it. */
export const WORLD_EFFECTS = {
    /** Gusts that run through trees, thorns and grass. */
    wind: true,
    /** Thin wisps of dust that the wind drives along the ground. */
    dust: true,
    /** A few embers that rise from the scorched ground, and the cinders that glow in it. They thicken as the world burns. */
    embers: true,
    /** The dragon is ahead: trees and thorns burn, the ground around them is scorched, and the edge of the light turns orange. */
    burning: true,
    /** Smoke from those fires, so none without them. */
    smoke: true,
    /** The dwarves are ahead: patches of sunlight drift over the edges of the valley, the mist thins and the colours return. */
    clearing: true,
    /** The shafts of light that fall on those patches, so none without them. */
    shafts: true,
};

/** How fast the world follows the game: it covers this share of the way in a second, and no more of the tide than that. After about 4 seconds it has caught up. */
const FOLLOW = 1.2;
const FASTEST = 0.45;

/** How far the tide must be out before the world shows it, and from where on it shows it in full. */
const SHOWS_FROM = 0.1;
const SHOWS_ALL = 0.6;
const shown = (ahead) => THREE.MathUtils.smoothstep(ahead, SHOWS_FROM, SHOWS_ALL);

/** How brightly the cinders glow in the scorched ground: hardly while nobody is ahead. */
const CINDERS = 0.3;
const CINDERS_BURNING = 1.2;

/* ---- the board's methods -------------------------------------------------------------------------- */

export const weatherMethods = {
    /** Starts the weather. The valley's materials, which come next, take the wind, the fires and the sunlight from `weather.uniforms`. */
    addWind() {
        this.weather = {
            effects: WORLD_EFFECTS,
            uniforms: {
                windTime: { value: 0 },
                windStrength: { value: 0 },
                // how bright the cinders in the scorched ground are
                cinders: { value: 0 },
                // how far the world burns, and how far the clouds have broken: one of them is always 0
                burning: { value: 0 },
                clearing: { value: 0 },
                land: { value: landMap() },
                fires: { value: fireMap() },
            },
            time: 0,
            // how the game stands (see tide.js), how the world shows it so far, and what setWorld holds it at
            game: { tide: 0, progress: 0 },
            tide: 0,
            progress: 0,
            forced: null,
            calm: window.matchMedia("(prefers-reduced-motion: reduce)"),
        };
    },

    /** Puts dust, embers, fires and shafts of light over the valley, once the figures stand in it. */
    addWeather() {
        const w = this.weather;
        const uniforms = worldUniforms(w.uniforms);
        const down = new THREE.Vector3(0, -1, 0);
        const heightAt = (x, z) => {
            this.raycaster.set(new THREE.Vector3(x, 9, z), down);
            return this.raycaster.intersectObjects([this.land.ground, this.land.cliffs], false)[0].point.y;
        };
        w.dust = makeDust(uniforms, this.scene.fog.color, [this.dragon, ...this.dwarves].map(({ figure }) => figure));
        w.embers = makeEmbers(uniforms);
        w.flames = makeFlames(uniforms, heightAt, this.land.remains.geometry.attributes.position);
        w.smoke = makeSmoke(uniforms, heightAt);
        w.shafts = makeShafts(uniforms, heightAt);
        this.scene.add(w.dust, w.embers, w.flames, w.smoke, w.shafts);
        this.animateWeather(0);
    },

    /** Has the world show that the game stands at `tide` and `progress` (see tide.js), slowly unless `atOnce`. Without them there is no game. */
    followGame(tide = 0, progress = 0, atOnce = false) {
        this.weather.game = { tide, progress };
        if (atOnce) this.reachWorld();
    },

    /** For review: holds the world at `tide` and `progress`, whatever the game says. Without them it follows the game again. */
    setWorld(tide, progress = 0) {
        this.weather.forced = tide === undefined ? null : { tide, progress };
        this.reachWorld();
    },

    /** Shows how the game stands at once. */
    reachWorld() {
        const { forced, game } = this.weather;
        const { tide, progress } = forced || game;
        Object.assign(this.weather, { tide, progress });
    },

    /** Lets nothing of how the game stands show in what is drawn before the next animateWeather(): the card pictures are taken in the same valley. */
    calmWorld() {
        const { burning, clearing, cinders } = this.weather.uniforms;
        burning.value = clearing.value = 0;
        cinders.value = this.weather.effects.embers ? CINDERS : 0;
    },

    /** Moves the weather on by `dt` seconds. It stands still, without dust and embers, for whoever asks for less motion. */
    animateWeather(dt) {
        const w = this.weather;
        const goal = w.forced || w.game;
        const share = 1 - Math.exp(-dt * FOLLOW);
        w.tide += THREE.MathUtils.clamp((goal.tide - w.tide) * share, -FASTEST * dt, FASTEST * dt);
        w.progress += (goal.progress - w.progress) * share;

        const moves = !w.calm.matches;
        if (moves) w.time += dt;
        w.uniforms.windTime.value = w.time;
        w.uniforms.windStrength.value = w.effects.wind ? 1 : 0;
        const burning = w.effects.burning ? shown(w.tide) : 0;
        const clearing = w.effects.clearing ? shown(-w.tide) : 0;
        w.uniforms.burning.value = burning;
        w.uniforms.clearing.value = clearing;
        w.uniforms.cinders.value = w.effects.embers ? THREE.MathUtils.lerp(CINDERS, CINDERS_BURNING, burning) * (1 - clearing) : 0;
        w.dust.visible = w.effects.dust && moves;
        w.embers.visible = w.effects.embers && moves && clearing < 1;
        w.flames.visible = burning > 0;
        w.smoke.visible = w.effects.smoke && burning > 0;
        w.shafts.visible = w.effects.shafts && clearing > 0;
    },
};
