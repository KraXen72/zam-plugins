// Board methods for the weather of the valley: wind in the trees and the grass, wisps of dust along the
// ground and embers from the ground that the dragon has burnt (mixed into Board.prototype by board3d.js).
// It also holds how the game stands (see tide.js), for the parts of the world that show it.
//
// The graphics card moves all of it, from one clock and a few fixed numbers per wisp and ember: the
// processor works none of them out, and nothing is allocated per frame. The weather has a clock and a chance
// of its own. The board's timers and sparks would keep the board at its full frame rate and make the computer
// player wait, and the test tools count on Math.random for the deal.
//
// Embers never show on a playable hex, and dust lies thinner there: nothing may hide a figure or look like a mark.

import * as THREE from "three";
import { LEEWARD, SCORCHED, chance, cliffAt, groundHeight, offBoard } from "../models/valley-land.mjs";
import { FIRE, VALLEY } from "./palette.js";

/** The parts of the weather. Each can be turned off by itself, and the game looks finished without it. */
export const WORLD_EFFECTS = {
    /** Gusts that run through trees, thorns and grass. */
    wind: true,
    /** Thin wisps of dust that the wind drives along the ground. */
    dust: true,
    /** A few embers that rise from the scorched ground, and the cinders that glow in it. */
    embers: true,
};

/** How many of each there are. Together at most 60. */
const WISPS = 30;
const EMBERS = 26;

/** How fast the world follows the game: after 4 seconds it has caught up. */
const FOLLOW = 1.2;

/** Which way the wind blows along the ground, as [x, z]. */
const DOWNWIND = new THREE.Vector2(LEEWARD[0], LEEWARD[2]).normalize();
const vec2 = ({ x, y }) => `vec2( ${x.toFixed(4)}, ${y.toFixed(4)} )`;

/**
 * For shaders: `gustAt(at)` is how hard the wind blows at the place `at` (x, z) now, from 0 to 1. Gusts are
 * broad, uneven fronts that run over the valley with the wind. It needs WIND_UNIFORMS of the weather's uniforms.
 */
export const WIND = /* glsl */ `
uniform float windTime;
uniform float windStrength;
const vec2 downwind = ${vec2(DOWNWIND)};
const vec2 crosswind = vec2( - downwind.y, downwind.x );
float gustAt( vec2 at ) {
	float along = dot( at, downwind ) - 2.1 * windTime;
	float across = dot( at, crosswind );
	float front = 0.5 + 0.5 * sin( 0.62 * along + 0.8 * sin( 0.55 * across + 0.23 * windTime ) );
	float body = 0.5 + 0.5 * sin( 0.23 * along - 0.71 * across + 1.7 );
	return windStrength * ( 0.12 + 0.88 * front * front * ( 0.35 + 0.65 * body ) );
}
`;

/** The uniforms that WIND reads, from the board's `weather.uniforms`. */
export const windUniforms = ({ windTime, windStrength }) => ({ windTime, windStrength });

/* ---- the lie of the land ---------------------------------------------------------------------- */

/** The square around the board that landMap covers reaches this far from its middle, with this many points along each side. */
const LAND_REACH = 9.5;
const LAND_POINTS = 48;

/**
 * The land as the weather needs it, as a texture over the ground: how high it is (red), how far a place lies
 * outside the playable hexes (green, negative on them), and how far behind the foot of the cliffs (blue).
 */
function landMap() {
    const data = new Uint16Array(LAND_POINTS * LAND_POINTS * 4);
    const at = (i) => ((i + 0.5) / LAND_POINTS) * 2 * LAND_REACH - LAND_REACH;
    for (let k = 0; k < LAND_POINTS; k++)
        for (let i = 0; i < LAND_POINTS; i++) {
            const [x, z] = [at(i), at(k)];
            const values = [groundHeight(x, z), offBoard(x, z), cliffAt(x, z).behind, 1];
            data.set(values.map(THREE.DataUtils.toHalfFloat), (k * LAND_POINTS + i) * 4);
        }
    const texture = new THREE.DataTexture(data, LAND_POINTS, LAND_POINTS, THREE.RGBAFormat, THREE.HalfFloatType);
    texture.magFilter = texture.minFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return texture;
}

/** What the shaders of dust and embers share. */
const PARS = /* glsl */ `
attribute vec4 lot;
uniform sampler2D land;
${WIND}
vec3 landAt( vec2 at ) { return texture2D( land, at / ${(2 * LAND_REACH).toFixed(1)} + 0.5 ).rgb; }
/** Numbers from 0 to 1 for the \`turn\`-th life of this wisp or ember. */
vec3 chanceOf( float turn ) { return fract( sin( vec3( 12.9898, 78.233, 37.719 ) * ( lot.x * 7.13 + mod( turn, 97.0 ) * 0.317 + 1.0 ) ) * 4758.5453 ); }
`;

/** `count` copies of a square with sides 2 long, in `along` by `across` pieces, each with four numbers from 0 to 1 of its own (`lot`). */
function copies(count, along, across, seed) {
    const square = new THREE.PlaneGeometry(2, 2, along, across);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = square.index;
    geometry.setAttribute("position", square.attributes.position);
    const lots = Float32Array.from({ length: count * 4 }, (_, n) => chance(n, seed));
    // evenly over the years of their lives, so that there are always about as many
    for (let i = 0; i < count; i++) lots[i * 4 + 1] = (i + 0.5) / count;
    geometry.setAttribute("lot", new THREE.InstancedBufferAttribute(lots, 4));
    geometry.instanceCount = count;
    return geometry;
}

/** A mesh of the weather, drawn as the `order`-th of everything see-through. */
function weatherMesh(geometry, material, order) {
    const mesh = new THREE.Mesh(geometry, material);
    // the shaders place it
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = order;
    return mesh;
}

/* ---- dust --------------------------------------------------------------------------------------- */

/**
 * Long, soft strips that lie on the land and drift with the wind, ragged like smoke. They part around the
 * `figures`, whose ground must stay darker than they are (see look.mjs measure).
 */
function makeDust(uniforms, mistColour, figures) {
    const material = new THREE.ShaderMaterial({
        uniforms: { ...uniforms, earth: { value: new THREE.Color(VALLEY.mudLight) }, mistColour: { value: mistColour }, figures: { value: figures.map(({ position }) => position) } },
        vertexShader: `${PARS}
uniform vec3 figures[ ${figures.length} ];
varying vec2 vOn;
varying vec2 vRagged;
varying float vThick;
varying float vHead;
void main() {
	float life = mix( 6.0, 10.0, lot.z );
	float turn = windTime / life + lot.y;
	float age = fract( turn );
	vec3 own = chanceOf( floor( turn ) );
	vec2 size = vec2( mix( 1.3, 2.4, own.z ), mix( 0.28, 0.6, lot.w ) );
	// it crosses the valley somewhere, and moves on while it lives
	vec2 middle = downwind * ( mix( - 6.5, 4.5, own.x ) + 1.5 * life * age ) + crosswind * mix( - 6.0, 6.0, own.y );
	float along = position.x * size.x;
	vec2 at = middle + downwind * along + crosswind * ( position.y * size.y + 0.22 * sin( along * 1.7 - windTime * 0.7 + lot.x * 40.0 ) );
	vec3 ground = landAt( at );
	float arch = pow( 1.0 - position.y * position.y, 2.0 );
	vOn = position.xy;
	vHead = lot.x;
	// the raggedness drifts back through it: the wisp rolls over the ground
	vRagged = vec2( along * 1.3 - windTime * 0.5, position.y * size.y * 4.5 + 0.6 * along ) + lot.xw * 60.0;
	vThick = smoothstep( 0.0, 0.25, age ) * smoothstep( 1.0, 0.6, age )
		* ( 0.35 + 0.65 * gustAt( middle ) )
		* mix( 0.24, 1.0, smoothstep( - 0.3, 0.9, ground.g ) ) * smoothstep( 0.4, - 0.6, ground.b );
	for ( int i = 0; i < ${figures.length}; i ++ ) vThick *= smoothstep( 1.0, 2.0, distance( at, figures[ i ].xz ) );
	// over the pool it stays as high as the bank, which would cut it off
	vec3 place = vec3( at.x, max( ground.r, 0.0 ) + 0.06 + 0.1 * arch, at.y );
	// seen along the ground, a strip would be a hard line
	vThick *= smoothstep( 0.05, 0.65, normalize( cameraPosition - place ).y );
	gl_Position = projectionMatrix * viewMatrix * vec4( place, 1.0 );
}`,
        fragmentShader: `
uniform vec3 earth;
uniform vec3 mistColour;
varying vec2 vOn;
varying vec2 vRagged;
varying float vThick;
/** Which end of the wisp is the longer one, from 0 to 1. */
varying float vHead;
float lattice( vec2 i ) { return fract( sin( dot( mod( i, 289.0 ), vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float noise( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = p - i;
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( lattice( i ), lattice( i + vec2( 1, 0 ) ), f.x ), mix( lattice( i + vec2( 0, 1 ) ), lattice( i + vec2( 1, 1 ) ), f.x ), f.y );
}
void main() {
	float ends = smoothstep( - 1.0, mix( - 0.7, 0.5, vHead ), vOn.x ) * smoothstep( 1.0, mix( - 0.5, 0.7, vHead ), vOn.x );
	float edge = ends * ( 1.0 - vOn.y * vOn.y );
	float ragged = 0.55 * noise( vRagged ) + 0.3 * noise( vRagged * vec2( 2.3, 2.7 ) + 7.0 ) + 0.15 * noise( vRagged * vec2( 5.1, 6.3 ) + 3.0 );
	// its edges fray first
	float dust = smoothstep( 0.0, 0.5, ragged - 0.64 + 0.4 * edge ) * smoothstep( 0.0, 0.7, edge ) * vThick;
	// and it has gaps along its length
	dust *= smoothstep( 0.2, 0.7, noise( vRagged * vec2( 0.8, 0.35 ) + 31.0 ) );
	gl_FragColor = vec4( mix( earth, mistColour, 0.3 ), 0.7 * dust );
}`,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
    });
    // under the hexes' lines (see hexes.js) and the figures' shadows: it never covers them
    return weatherMesh(copies(WISPS, 14, 4, 501), material, -2);
}

/* ---- embers ------------------------------------------------------------------------------------- */

/** Sparks that rise from the scorched ground, blow away with the wind, and go out: white-hot, orange, then a dull red. */
function makeEmbers(uniforms) {
    const material = new THREE.ShaderMaterial({
        uniforms: { ...uniforms, fire: { value: new THREE.Color(FIRE) }, scorched: { value: SCORCHED.map((place) => new THREE.Vector3(...place)) } },
        vertexShader: `${PARS}
uniform vec3 scorched[ ${SCORCHED.length} ];
varying vec2 vOn;
varying float vHeat;
void main() {
	float life = mix( 2.6, 5.0, lot.z );
	// most of the time it is only waiting for its next life
	float turn = windTime / ( life * 1.7 ) + lot.y;
	float age = fract( turn ) * 1.7;
	vec3 own = chanceOf( floor( turn ) );
	vec3 from = scorched[ int( floor( lot.x * ${(SCORCHED.length - 0.001).toFixed(3)} ) ) ];
	vec2 start = from.xy + from.z * 0.75 * sqrt( own.x ) * vec2( cos( own.y * 6.2832 ), sin( own.y * 6.2832 ) );
	float seconds = age * life;
	float drift = mix( 0.35, 0.8, own.z ) * seconds + 0.09 * seconds * seconds;
	vec2 sway = 0.16 * age * vec2( sin( windTime * 2.3 + lot.w * 50.0 ), cos( windTime * 1.9 + lot.z * 50.0 ) );
	vec2 at = start + downwind * drift + sway;
	float up = mix( 0.9, 2.3, lot.w ) * ( 1.0 - exp( - 1.9 * age ) );
	vec3 place = vec3( at.x, landAt( start ).r + 0.04 + up, at.y );

	// never before a playable hex, from wherever the camera looks: where does it cover the ground?
	vec2 behind = cameraPosition.xz + ( place.xz - cameraPosition.xz ) * cameraPosition.y / max( cameraPosition.y - place.y, 0.1 );
	float clear = smoothstep( 0.12, 0.6, landAt( behind ).g );

	float flicker = 0.75 + 0.25 * sin( windTime * ( 9.0 + 6.0 * lot.w ) + lot.x * 90.0 );
	vHeat = step( age, 1.0 ) * smoothstep( 0.0, 0.08, age ) * ( 1.0 - age ) * flicker * clear;
	vOn = position.xy;

	// a little longer the way it flies
	vec4 seen = viewMatrix * vec4( place, 1.0 );
	vec2 flight = ( viewMatrix * vec4( downwind.x, 0.9 * exp( - 1.9 * age ), downwind.y, 0.0 ) ).xy;
	flight = normalize( flight + 0.0001 );
	float size = mix( 0.028, 0.072, own.y * own.y ) * ( 1.0 - 0.45 * age ) * step( 0.001, vHeat );
	// close to the camera they stay sparks
	size = min( size, - 0.0045 * seen.z );
	seen.xy += size * ( mix( 1.3, 2.4, lot.w ) * position.x * flight + position.y * vec2( - flight.y, flight.x ) );
	gl_Position = projectionMatrix * seen;
}`,
        fragmentShader: `
uniform vec3 fire;
varying vec2 vOn;
varying float vHeat;
void main() {
	float from = dot( vOn, vOn );
	float core = exp( - 9.0 * from ) * smoothstep( 1.0, 0.6, from );
	vec3 colour = mix( fire * vec3( 1.0, 0.45, 0.3 ), fire * vec3( 1.0, 1.9, 3.0 ), smoothstep( 0.25, 0.95, vHeat ) );
	gl_FragColor = vec4( colour * core * 9.0 * vHeat, 1.0 );
}`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
    });
    return weatherMesh(copies(EMBERS, 1, 1, 601), material, 3);
}

/* ---- the board's methods -------------------------------------------------------------------------- */

export const weatherMethods = {
    /** Starts the weather. The valley's materials, which come next, take the wind from `weather.uniforms`. */
    addWind() {
        this.weather = {
            effects: WORLD_EFFECTS,
            uniforms: {
                windTime: { value: 0 },
                windStrength: { value: 0 },
                // how bright the cinders in the scorched ground are
                cinders: { value: 0 },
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

    /** Puts dust and embers over the valley, once the figures stand in it. */
    addDustAndEmbers() {
        const w = this.weather;
        const uniforms = { ...windUniforms(w.uniforms), land: { value: landMap() } };
        w.dust = makeDust(uniforms, this.scene.fog.color, [this.dragon, ...this.dwarves].map(({ figure }) => figure));
        w.embers = makeEmbers(uniforms);
        this.scene.add(w.dust, w.embers);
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

    /** Moves the weather on by `dt` seconds. It stands still, without dust and embers, for whoever asks for less motion. */
    animateWeather(dt) {
        const w = this.weather;
        const goal = w.forced || w.game;
        const share = 1 - Math.exp(-dt * FOLLOW);
        w.tide += (goal.tide - w.tide) * share;
        w.progress += (goal.progress - w.progress) * share;

        const moves = !w.calm.matches;
        if (moves) w.time += dt;
        w.uniforms.windTime.value = w.time;
        w.uniforms.windStrength.value = w.effects.wind ? 1 : 0;
        w.uniforms.cinders.value = w.effects.embers ? 1 : 0;
        w.dust.visible = w.effects.dust && moves;
        w.embers.visible = w.effects.embers && moves;
    },
};
