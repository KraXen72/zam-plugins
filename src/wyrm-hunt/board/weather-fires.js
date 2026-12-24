// The dragon is ahead: the trees and thorns at the edges of the valley burn (see weather.js). Which of them
// burns from when, the map of their light that the valley's materials read, the flames, and the smoke.

import * as THREE from "three";
import { THORNS, TREES, chance, offBoard } from "../models/valley-land.mjs";
import { FIRE } from "./palette.js";
import { NOISE, PARS, copies, groundMap, weatherMesh } from "./weather-parts.js";

/** How high the trees are that burn (see SHAPES in valley-remains.mjs). The fallen ones lie too wet. */
const HEIGHTS = { crooked: 2.8, swept: 2.9, young: 2.0, burnt: 2.2, snapped: 1.6 };

/** Every fire: where it burns, how high the tree is, 0 for thorns, how large the fire is, and how far the world must burn before it catches (0 to 0.7). */
export const FIRES = [
    ...TREES.filter(([shape]) => HEIGHTS[shape]).map(([shape, [x, z], { size = 1 }]) => ({ x, z, tall: HEIGHTS[shape] * size, size: 1 })),
    ...THORNS.map(([x, z, size]) => ({ x, z, tall: 0, size: 0.8 * size })),
    // each next one far from the last
].map((fire, i) => ({ ...fire, catches: 0.7 * ((i * 0.618 + 0.76) % 1) ** 0.7 }));

const smooth = (from, to, value) => THREE.MathUtils.smoothstep(value, from, to);

/** The fires as a map of the ground for `firesAt` (see weather-parts.js): their light, from when on, how far the ground is burnt, and what is in flames. */
export const fireMap = () =>
    groundMap((x, z) => {
        let [light, catches, flames] = [0, 0, 0];
        for (const fire of FIRES) {
            const far = Math.hypot(x - fire.x, z - fire.z) / fire.size;
            const share = 1 / (1 + (far / 0.75) ** 2) ** 2;
            light += share;
            catches += share * fire.catches;
            flames = Math.max(flames, 1 - smooth(0.6, 1.2, far));
        }
        const off = offBoard(x, z);
        return [Math.min(1.2, light) * smooth(0, 0.7, off), catches / light, Math.min(1, 0.45 + 1.4 * light) * smooth(0.1, 0.7, off), flames];
    });

/** Where the flames stand, as [x, y, z, catches]: one in each thorn bush and three up each tree, which the wind has bent. `heightAt(x, z)` is how high the land lies. */
function flamePlaces(heightAt) {
    return FIRES.flatMap(({ x, z, tall, catches }) => {
        const foot = heightAt(x, z);
        if (!tall) return [[x, foot, z, catches]];
        return [0.02, 0.34, 0.62].map((t, k) => {
            const bent = 0.42 * tall * t * t;
            return [x + bent + 0.3 * (chance(k, 3, 811) - 0.5), foot + t * tall, z + 0.36 * bent, Math.min(0.7, catches + 0.08 * k)];
        });
    });
}

/** The flames: each a tongue that stands upright and leans with the wind, white-hot at its heart. */
export function makeFlames(uniforms, heightAt) {
    const material = new THREE.ShaderMaterial({
        uniforms: { ...uniforms, fire: { value: new THREE.Color(FIRE) } },
        vertexShader: `${PARS}
uniform float burning;
attribute vec4 place;
varying vec2 vOn;
varying vec2 vSeed;
varying float vHeat;
void main() {
	float caught = smoothstep( place.w, place.w + 0.3, burning );
	vHeat = caught * smoothstep( 0.1, 0.9, clearOfHexes( place.xyz + vec3( 0.0, 0.35, 0.0 ) ) );
	vOn = vec2( position.x, 0.5 + 0.5 * position.y );
	vSeed = lot.xw * 47.0;
	vec4 seen = viewMatrix * vec4( place.xyz, 1.0 );
	// it leans with the wind, and more in a gust
	float gust = gustAt( place.xz );
	vec3 rises = vec3( downwind.x * ( 0.25 + 0.6 * gust ), 1.0, downwind.y * ( 0.25 + 0.6 * gust ) );
	vec2 up = ( viewMatrix * vec4( rises, 0.0 ) ).xy;
	// seen from above it is shorter, but it never lies flat
	float tall = mix( 1.25, 1.95, lot.z ) * ( 0.45 + 0.55 * min( 1.0, length( up ) ) ) * ( 0.25 + 0.75 * caught ) * ( 0.94 + 0.06 * sin( windTime * 5.1 + lot.x * 40.0 ) );
	// right before the camera it does not fill the picture
	tall = min( tall, - 0.14 * seen.z );
	up = normalize( up + vec2( 0.0, 0.001 ) );
	float wide = mix( 0.5, 0.75, lot.x ) * ( 0.5 + 0.5 * caught ) * step( 0.001, vHeat );
	wide = min( wide, 0.5 * tall );
	seen.xy += up * tall * ( vOn.y - 0.12 ) + vec2( up.y, - up.x ) * wide * position.x;
	gl_Position = projectionMatrix * seen;
}`,
        fragmentShader: `
uniform float windTime;
uniform vec3 fire;
varying vec2 vOn;
varying vec2 vSeed;
varying float vHeat;
${NOISE}
void main() {
	float y = vOn.y;
	vec2 at = vec2( vOn.x * 2.1, y * 2.6 - windTime * 1.9 ) + vSeed;
	float licks = 0.6 * noise( at * 1.4 ) + 0.4 * noise( at * vec2( 3.3, 2.7 ) + 5.0 );
	// the tongues sway more the higher they reach
	float x = vOn.x + ( noise( vec2( y * 1.6 - windTime * 1.3, vSeed.x ) ) - 0.5 ) * 1.1 * y;
	float body = 1.0 - abs( x ) / ( 0.12 + 0.72 * pow( 1.0 - y, 0.7 ) * smoothstep( - 0.25, 0.2, y ) );
	float heat = body * 0.85 + ( licks - 0.6 ) * ( 1.0 + 2.0 * y ) - 0.25 * y;
	heat = smoothstep( 0.0, 0.62, heat ) * smoothstep( 0.0, 0.12, y ) * smoothstep( 1.0, 0.8, y ) * smoothstep( 1.0, 0.85, abs( vOn.x ) ) * vHeat;
	vec3 colour = mix( fire * vec3( 0.7, 0.22, 0.1 ), fire * vec3( 1.25, 0.9, 0.35 ), smoothstep( 0.1, 0.75, heat ) );
	colour = mix( colour, fire * vec3( 1.6, 2.3, 2.6 ), smoothstep( 0.75, 1.0, heat ) );
	gl_FragColor = vec4( colour * heat * 1.6, 0.55 * heat );
}`,
        transparent: true,
        premultipliedAlpha: true,
        depthWrite: false,
    });
    const places = flamePlaces(heightAt);
    return weatherMesh(copies(places.length, 1, 1, 701, places), material, 2.8);
}

/** Where columns of smoke rise behind the cliffs, for a camera that looks along the ground. */
const FAR_SMOKE = [[-5.2, -9.6], [2.6, -10.2], [9.6, -5.4], [-10.4, -2.2]];
/** How many fires give off smoke that one sees. */
const NEAR_SMOKE = 10;
const SMOKES = FAR_SMOKE.length + NEAR_SMOKE;

/** Smoke that rolls up from the fires and blows away over the edge of the valley: brown and heavy, and lit by the fire at its foot. */
export function makeSmoke(uniforms, heightAt) {
    const material = new THREE.ShaderMaterial({
        uniforms: { ...uniforms, fire: { value: new THREE.Color(FIRE) } },
        vertexShader: `${PARS}
uniform float burning;
attribute vec4 place;
varying vec2 vOn;
varying vec2 vSeed;
varying float vThick;
void main() {
	bool far = lot.y > ${(NEAR_SMOKE / SMOKES).toFixed(4)};
	float tall = far ? 6.5 : mix( 2.2, 3.2, lot.z );
	float wide = far ? 1.7 : mix( 0.6, 0.95, lot.x );
	float up = 0.5 + 0.5 * position.y;
	vOn = vec2( position.x, up );
	vSeed = lot.xz * 53.0;
	// the higher it is, the more the wind takes it
	vec3 at = place.xyz + vec3( downwind.x * 0.75 * up * up, up, downwind.y * 0.75 * up * up ) * tall;
	vec3 along = vec3( downwind.x * 1.5 * up, 1.0, downwind.y * 1.5 * up );
	vec4 seen = viewMatrix * vec4( at, 1.0 );
	vec2 across = ( viewMatrix * vec4( along, 0.0 ) ).xy;
	across = normalize( vec2( across.y, - across.x ) + 0.0001 );
	vThick = smoothstep( place.w, place.w + 0.35, burning ) * clearOfHexes( at );
	seen.xy += across * position.x * wide * ( 0.35 + 0.9 * up );
	gl_Position = projectionMatrix * seen;
}`,
        fragmentShader: `
uniform float windTime;
uniform vec3 fire;
varying vec2 vOn;
varying vec2 vSeed;
varying float vThick;
${NOISE}
void main() {
	float y = vOn.y;
	vec2 at = vec2( vOn.x * ( 0.7 + 0.7 * y ), y * 2.6 - windTime * 0.42 ) + vSeed;
	float rolls = 0.55 * noise( at * 1.7 ) + 0.3 * noise( at * 3.9 + 3.0 ) + 0.15 * noise( at * 8.3 + 9.0 );
	float body = ( 1.0 - vOn.x * vOn.x ) * smoothstep( 0.0, 0.14, y ) * smoothstep( 1.0, 0.45, y );
	float smoke = smoothstep( 0.05, 0.6, rolls - 0.62 + 0.75 * body ) * body * vThick;
	vec3 colour = mix( vec3( 0.022, 0.018, 0.016 ), vec3( 0.12, 0.09, 0.075 ), smoothstep( 0.35, 0.75, rolls ) );
	colour += fire * 0.4 * exp( - 5.5 * y ) * rolls;
	gl_FragColor = vec4( colour, 0.8 * smoke );
}`,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
    });
    const near = Array.from({ length: NEAR_SMOKE }, (_, n) => FIRES[Math.floor((n * FIRES.length) / NEAR_SMOKE)]);
    const places = [...near.map(({ x, z, tall, catches }) => [x, heightAt(x, z) + 0.3 * tall + 0.3, z, catches]), ...FAR_SMOKE.map(([x, z], n) => [x, 0.5, z, 0.15 * n])];
    return weatherMesh(copies(SMOKES, 2, 7, 751, places), material, 2.6);
}
