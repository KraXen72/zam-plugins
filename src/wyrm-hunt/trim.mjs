// Leaves out of the widget's script what the game never uses of the libraries.
//
// esbuild already drops whatever nobody imports. But three.js is mostly one large renderer, which names every kind of
// light, material and texture there is, and its classes bring all their methods. So:
//
//   1. trimPlugin() has esbuild bundle three.js from its sources, with stand-ins for whole parts (STAND_INS) and with
//      shaders from which everything is gone that only the features in OFF would compile in.
//   2. trimBundle() goes over the finished bundle. It drops the questions whose answer is always no ("is this a
//      sprite?", where nothing makes sprites), the methods and functions that nothing names, and the comments and the
//      indentation of the shaders.
//
// The graphics card gets the same shaders as before. When the game begins to use something that is left out here, the
// build stops and says so (see checkSources), or a stand-in throws.

import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { parseSync, transformFromAstSync, traverse, types as t } from "@babel/core";

const { resolve } = createRequire(import.meta.url);
const threeFile = resolve("three/src/Three.js");
const postprocessingFile = join(dirname(resolve("postprocessing")), "index.js");

/* ---- what the game does without ---------------------------------------------------------------------- */

/** What these properties of a material switch on. A material can have none of them, so the renderer need not ask. */
const OFF_PROPERTIES = `
alphaHash alphaMap alphaTest alphaToCoverage anisotropy anisotropyMap aoMap bumpMap clearcoat clearcoatMap clearcoatNormalMap
clearcoatRoughnessMap diffuseRoughness diffuseRoughnessMap dispersion displacementMap dithering emissiveMap gradientMap
iridescence iridescenceMap iridescenceThicknessMap lightMap matcap metalnessMap normalMap retroreflection retroreflectivity roughnessMap
sheen sheenColorMap sheenRoughnessMap specularColorMap specularIntensityMap specularMap thicknessMap transmission transmissionMap wireframe
`.trim().split(/\s+/);

/** The renderer's own words for those and for more that never happens: the properties of its \`parameters\`, which stand for a macro each. */
const OFF_PARAMETERS = `
batching batchingColor decodeVideoTexture decodeVideoTextureEmissive extensionClipCullDistance extensionMultiDraw fogExp2 instancingMorph logarithmicDepthBuffer
morphColors normalMapObjectSpace normalMapTangentSpace packedNormalMap pointsUvs reversedDepthBuffer sizeAttenuation vertexTangents
vertexUv1s vertexUv2s vertexUv3s
`.trim().split(/\s+/);
const OFF_MAPS = [...OFF_PROPERTIES, ...OFF_PARAMETERS].filter((name) => name.endsWith("Map")).map((name) => name + "Uv");

/** Kinds of lights and the like of which there is never one: the numbers in the renderer's \`parameters\`. */
const NONE_OF = `
numClipIntersection numClippingPlanes numLightProbeGrids numLightProbes numPointLightShadows numRectAreaLights numSpotLightMaps numSpotLightShadows
numSpotLightShadowsWithMaps numSpotLights numSunLightShadows numSunLights
`.trim().split(/\s+/);

/** The macros that stand for all this in the shaders. They are never defined, or 0. The only kind of shadow there is, is there wherever a shader asks for it. */
export const OFF = new Map([
    ...`
ALPHA_TO_COVERAGE DECODE_VIDEO_TEXTURE DECODE_VIDEO_TEXTURE_EMISSIVE DITHERING ENVMAP_TYPE_CUBE FOG_EXP2 IOR PHYSICAL SHADOWMAP_TYPE_BASIC
SHADOWMAP_TYPE_VSM USE_ALPHAHASH USE_ALPHAMAP USE_ALPHATEST USE_ANISOTROPY USE_ANISOTROPYMAP USE_AOMAP USE_BATCHING USE_BATCHING_COLOR
USE_BUMPMAP USE_CLEARCOAT USE_CLEARCOATMAP USE_CLEARCOAT_NORMALMAP USE_CLEARCOAT_ROUGHNESSMAP USE_CLIP_DISTANCE USE_DIFFUSE_ROUGHNESS
USE_DIFFUSE_ROUGHNESSMAP USE_DISPERSION USE_DISPLACEMENTMAP USE_EMISSIVEMAP USE_GRADIENTMAP USE_INSTANCING_MORPH USE_IRIDESCENCE
USE_IRIDESCENCEMAP USE_IRIDESCENCE_THICKNESSMAP USE_LIGHTMAP USE_LIGHT_PROBES USE_LOGARITHMIC_DEPTH_BUFFER USE_MATCAP USE_METALNESSMAP
USE_MORPHCOLORS USE_NORMALMAP USE_NORMALMAP_OBJECTSPACE USE_NORMALMAP_TANGENTSPACE USE_PACKED_NORMALMAP USE_POINTS_UV USE_RETROREFLECTION
USE_REVERSED_DEPTH_BUFFER USE_ROUGHNESSMAP USE_SHEEN USE_SHEEN_COLORMAP USE_SHEEN_ROUGHNESSMAP USE_SIZEATTENUATION USE_SPECULAR USE_SPECULARMAP
USE_SPECULAR_COLORMAP USE_SPECULAR_INTENSITYMAP USE_TANGENT USE_THICKNESSMAP USE_TRANSMISSION USE_TRANSMISSIONMAP USE_UV1 USE_UV2 USE_UV3
`.trim().split(/\s+/).map((name) => [name, undefined]),
    ...`
NUM_CLIPPING_PLANES NUM_LIGHT_PROBE_GRIDS NUM_POINT_LIGHT_SHADOWS NUM_RECT_AREA_LIGHTS NUM_SPOT_LIGHTS NUM_SPOT_LIGHT_COORDS NUM_SPOT_LIGHT_MAPS
NUM_SPOT_LIGHT_SHADOWS NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS NUM_SUN_LIGHTS NUM_SUN_LIGHT_SHADOWS UNION_CLIPPING_PLANES
`.trim().split(/\s+/).map((name) => [name, 0]),
    ["SHADOWMAP_TYPE_PCF", 1],
]);

/** Kinds of things that three.js names itself, so that trimBundle() could not know that the game has none. */
const OFF_FLAGS = ["isSunLight", "isData3DTexture"];

/** The entries of three.js's ShaderLib that no material here has. */
const OFF_SHADERS = ["phong", "toon", "matcap", "points", "dashed", "normal", "sprite", "backgroundCube", "cube", "equirect", "distance", "shadow"];

/** Tones that nothing here asks for. A shader that does is not compiled. */
const OFF_TONES = ["Reinhard", "Cineon", "AgX", "Neutral", "Custom"].map((name) => name + "ToneMapping");

/* ---- shaders ---------------------------------------------------------------------------------------- */

/**
 * The shader `source` without comments, indentation and empty lines. Within a line everything stays as it is, because the
 * game finds pieces of three.js's shaders by their text (see patch() in board/light.js). A shader in several pieces hands on
 * to the next piece which comment (`inside`, "//" or "/*") the text before it left open.
 */
export function trimShader(source, inside = "") {
    let text = "";
    for (let at = 0; at < source.length; ) {
        if (inside) {
            const end = source.indexOf(inside === "//" ? "\n" : "*/", at);
            if (end < 0) break;
            at = inside === "//" ? end : end + 2;
            // it keeps the words around it apart
            if (inside === "/*") text += " ";
            inside = "";
        } else {
            const start = source.slice(at).search(/\/[/*]/);
            if (start < 0) {
                text += source.slice(at);
                break;
            }
            text += source.slice(at, at + start);
            inside = source.slice(at + start, at + start + 2);
            at += start + 2;
        }
    }
    return { text: text.replace(/[ \t\r]*\n\s*/g, "\n"), inside };
}

/** What the condition of an `#if` comes to if all macros are as `known` says: true, false, or null if other macros count too. */
export function evaluate(condition, known) {
    const words = condition.match(/defined|\w+|&&|\|\||[<>=!]=|[<>!()]/g);
    let at = 0;
    const next = () => words[at++];
    const skip = (word) => {
        if (next() !== word) throw new Error("cannot read the condition " + condition);
    };
    const value = () => {
        const word = next();
        if (word === "!") {
            const of = value();
            return of === null ? null : !of;
        }
        if (word === "(") {
            const inner = either();
            skip(")");
            return inner;
        }
        if (word === "defined") {
            const isBare = words[at] !== "(";
            if (!isBare) skip("(");
            const name = next();
            if (!isBare) skip(")");
            return known.has(name) ? known.get(name) !== undefined : null;
        }
        if (/^\d+$/.test(word)) return Number(word);
        return known.has(word) ? (known.get(word) ?? 0) : null;
    };
    const compared = () => {
        const left = value();
        if (!/^([<>]=?|[!=]=)$/.test(words[at])) return left;
        const sign = next();
        const right = value();
        if (left === null || right === null) return null;
        return { "<": left < right, ">": left > right, "<=": left <= right, ">=": left >= right, "==": left === right, "!=": left !== right }[sign];
    };
    const both = () => {
        let all = compared();
        while (words[at] === "&&") {
            next();
            const right = compared();
            all = all === false || all === 0 || right === false || right === 0 ? false : all === null || right === null ? null : true;
        }
        return all;
    };
    const either = () => {
        let any = both();
        while (words[at] === "||") {
            next();
            const right = both();
            any = any || right ? true : any === null || right === null ? null : false;
        }
        return any;
    };
    const result = either();
    if (at !== words.length) throw new Error("cannot read the condition " + condition);
    return result === null ? null : !!result;
}

/** The shader `source` without the parts that are never compiled in when the macros are as `known` says. */
export function dropDeadBranches(source, known) {
    const lines = [];
    /** The #if's around the line: whether one is written, whether its last branch was a sure one, and whether the lines in it count. */
    const around = [];
    const isLive = () => around.every((block) => block.isLive);
    for (const line of source.split("\n")) {
        const [, directive, rest] = line.match(/^\s*#\s*(if|ifdef|ifndef|elif|else|endif|define|undef)\b(.*)/) ?? [];
        if (directive === "define" || directive === "undef") {
            if (isLive() && known.has(rest.trim().split(/\W/)[0])) throw new Error(`a shader defines ${rest.trim()}, which counts as never defined: update OFF in trim.mjs`);
        } else if (directive === "endif") {
            const { isWritten } = around.pop();
            if (isWritten && isLive()) lines.push(line);
            continue;
        } else if (directive) {
            const isFirst = directive.startsWith("if");
            if (isFirst) around.push({ isWritten: false, isSettled: false, isLive: true, hides: !isLive() });
            const block = around.at(-1);
            const condition = rest.replace(/\/\/.*/, "").trim();
            const answer = block.isSettled ? false : directive === "else" ? true : evaluate(directive === "ifdef" ? `defined(${condition})` : directive === "ifndef" ? `!defined(${condition})` : condition, known);
            block.isLive = answer !== false;
            if (answer) block.isSettled = true;
            if (!block.isLive || block.hides) continue;
            if (answer === null) lines.push(block.isWritten || isFirst ? line : "#if " + condition);
            else if (block.isWritten) lines.push("#else");
            if (answer === null) block.isWritten = true;
            continue;
        }
        if (isLive()) lines.push(line);
    }
    if (around.length) throw new Error("a shader has an #if without its #endif");
    let text = lines.join("\n");
    for (let before; before !== text; ) {
        before = text;
        text = text.replace(/^\s*#if.*\n(\s*#endif.*(\n|$))/gm, "").replace(/^\s*#else.*\n(?=\s*#endif)/gm, "");
    }
    return text;
}

/** The shader code `text`, trimmed, without the functions called `names`. */
export function dropShaderFunctions(text, names) {
    for (const name of names) {
        const start = text.search(new RegExp(`^\\w+ ${name}\\(`, "m"));
        if (start < 0) continue;
        let end = text.indexOf("{", start) + 1;
        for (let depth = 1; depth; end++) depth += { "{": 1, "}": -1 }[text[end]] ?? 0;
        text = text.slice(0, start) + text.slice(end).replace(/^\n/, "");
    }
    return text;
}

const INCLUDE = /^[ \t]*#include +<([\w\d./]+)>[ \t]*(?:\n|$)/gm;

/**
 * three.js's pieces of shaders, trimmed: those that a shader of the game can contain, by name. `others` is all other code
 * that may name one: a piece that it includes stays, even if it is empty now, since the game puts its own code there.
 */
export function trimChunks(chunks, others) {
    const trimmed = Object.fromEntries(Object.entries(chunks).map(([name, text]) => [name, trimShader(dropDeadBranches(text, OFF)).text.trim() + "\n"]));
    const named = new Set([...others.matchAll(/#include <(\w+)>|\bShaderChunk(?:\.|\[ ')(\w+)/g)].map(([, included, taken]) => included ?? taken));
    const isGone = (name) => !trimmed[name]?.trim() && !named.has(name);
    const kept = {};
    const keep = (name) => {
        if (name in kept || !(name in trimmed)) return;
        kept[name] = trimmed[name].replace(INCLUDE, (line, included) => (isGone(included) ? "" : line)).replace(/\n$/, "");
        for (const [, included] of trimmed[name].matchAll(INCLUDE)) if (!isGone(included)) keep(included);
    };
    for (const name of Object.keys(trimmed)) if (named.has(name)) keep(name);

    kept.tonemapping_pars_fragment = dropShaderFunctions(kept.tonemapping_pars_fragment, OFF_TONES);
    // and what nothing calls any more
    for (let isChanged = true; isChanged; ) {
        isChanged = false;
        const all = Object.values(kept).join("\n") + others;
        for (const [name, text] of Object.entries(kept)) {
            const uncalled = [...text.matchAll(/^\w+ (\w+)\([^;{]*\{/gm)].map(([, called]) => called).filter((called) => called !== "main" && all.split(new RegExp(`\\b${called}\\b`)).length === 2);
            kept[name] = dropShaderFunctions(text, uncalled);
            if (kept[name] !== text) isChanged = true;
        }
    }
    return kept;
}

/* ---- three.js without the parts that never run -------------------------------------------------------- */

const throws = (what) => `throw new Error("${what}: take its stand-in out of trim.mjs");`;

/** Files of three.js that the renderer asks for and the game does not need, and what takes their place. */
const STAND_INS = {
    "renderers/webxr/WebXRManager.js": `export class WebXRManager {
        enabled = false;
        isPresenting = false;
        addEventListener() {}
        removeEventListener() {}
        setAnimationLoop() {}
        getEnvironmentBlendMode() {}
        dispose() {}
    }`,
    "renderers/webgl/WebGLUniformsGroups.js": `export function WebGLUniformsGroups() { this.dispose = () => {}; this.update = this.bind = () => { ${throws("groups of uniforms")} }; }`,
    "renderers/webgl/WebGLOutput.js": `export function WebGLOutput() { ${throws("a renderer with an output buffer")} }`,
    // the only environment is a finished one (see lightFigures in board/light.js), and a background is a flat picture
    "renderers/webgl/WebGLEnvironments.js": `import { EquirectangularReflectionMapping } from "../../constants.js";
    export function WebGLEnvironments() {
        this.get = (texture, usePMREM) => {
            if (!texture) return null;
            if (texture.isTexture && (usePMREM ? !texture.isPMREMTexture : texture.mapping >= EquirectangularReflectionMapping)) ${throws("an environment that is not made by a PMREMGenerator")}
            return texture;
        };
        this.dispose = () => {};
    }`,
    "lights/PointLightShadow.js": `export class PointLightShadow { get autoUpdate() { ${throws("the shadow of a point light")} } dispose() {} }`,
    "math/interpolants/CubicInterpolant.js": `export class CubicInterpolant { constructor() { ${throws("smooth interpolation")} } }`,
    "math/interpolants/BezierInterpolant.js": `export class BezierInterpolant { constructor() { ${throws("Bezier interpolation")} } }`,
    // three-mesh-bvh changes its prototype
    "objects/BatchedMesh.js": `export class BatchedMesh { constructor() { ${throws("a BatchedMesh")} } }`,
    "math/FrustumArray.js": `export class FrustumArray {}`,
    "renderers/shaders/ShaderLib/vsm.glsl.js": `export const vertex = "", fragment = "";`,
};

/** The same for three-mesh-bvh: its raycast() for everything but meshes with a tree, which also names Line and Points. */
const RAYCAST = `import { Mesh } from "three";
const { raycast } = Mesh.prototype;
export function acceleratedRaycast(raycaster, intersects) {
    const { boundsTree } = this.geometry;
    if (boundsTree) boundsTree.raycastObject3D(this, raycaster, intersects);
    else raycast.call(this, raycaster, intersects);
}
export function computeBoundsTree() { ${throws("computeBoundsTree")} }
export function disposeBoundsTree() { ${throws("disposeBoundsTree")} }
export function computeBatchedBoundsTree() { ${throws("computeBatchedBoundsTree")} }
export function disposeBatchedBoundsTree() { ${throws("disposeBatchedBoundsTree")} }`;

/** Passes that postprocessing makes but that never run here: the bloom has a blur of its own (see BrightBlur in board/post.js), and the tones do not adapt. */
const IDLE_PASSES = ["KawaseBlurPass", "LuminancePass", "AdaptiveLuminancePass", "CopyPass", "MaskPass", "ClearMaskPass", "OverrideMaterialManager"];
const IDLE_PASS = `class {
    enabled = true;
    fullscreenMaterial = {};
    resolution = { copy() {}, setPreferredSize() {} };
    texture = null;
    initialize() {}
    setSize() {}
    dispose() {}
    render() { ${throws("a pass of postprocessing")} }
}`;
/** How its effects mix with the picture: only the kinds that ours use. Any other fails when the effects' shader is put together. */
const BLENDS = ["NORMAL", "SCREEN", "SRC"];

/** The code of postprocessing without the rest of these. */
function postprocessingSource() {
    const ast = parseSync(readFileSync(postprocessingFile, "utf8"), PARSING);
    const missing = new Set([...IDLE_PASSES, "blendFunctions"]);
    traverse(ast, {
        VariableDeclarator({ node }) {
            if (!missing.delete(node.id.name)) return;
            if (node.id.name === "blendFunctions") {
                const [list] = node.init.arguments;
                list.elements = list.elements.filter(({ elements: [kind] }) => BLENDS.includes(kind.property.name));
            } else node.init = t.identifier("IdlePass");
        },
    });
    if (missing.size) throw new Error("postprocessing has changed: update IDLE_PASSES in trim.mjs, which finds no " + [...missing]);
    return `var IdlePass = ${IDLE_PASS};\n${generate(ast)}`;
}

const readThree = (path) => readFileSync(join(dirname(threeFile), path), "utf8");

/** three.js's file `path` with something else for each of `changes`, by the name of a function or variable of it: its new body or value. */
function changedSource(path, changes) {
    const ast = parseSync(readThree(path), PARSING);
    const missing = new Set(Object.keys(changes));
    traverse(ast, {
        "FunctionDeclaration|VariableDeclarator"({ node }) {
            if (!missing.delete(node.id.name)) return;
            if (t.isFunctionDeclaration(node)) node.body = parseSync(changes[node.id.name], PARSING).program.body[0];
            else node.init = parseSync(`(${changes[node.id.name]})`, PARSING).program.body[0].expression;
        },
    });
    if (missing.size) throw new Error(`three.js has changed: update CHANGES in trim.mjs, which finds no ${[...missing]} in ${path}`);
    return generate(ast);
}

/** Parts of files of three.js that never run. */
const CHANGES = {
    "extras/PMREMGenerator.js": { _getBlurMaterial: `{ ${throws("a blurred environment")} }` },
    "renderers/webgl/WebGLTextures.js": { uploadCubeTexture: `{ ${throws("a cube of pictures")} }` },
    // three.js says so when it finds no colour of a name
    "math/Color.js": { _colorKeywords: "{}" },
};

/** three.js's ShaderLib without the shaders in OFF_SHADERS. */
function shaderLibSource() {
    const ast = parseSync(readThree("renderers/shaders/ShaderLib.js"), PARSING);
    traverse(ast, {
        VariableDeclarator({ node }) {
            if (node.id.name === "ShaderLib") node.init.properties = node.init.properties.filter(({ key }) => !OFF_SHADERS.includes(key.name));
        },
    });
    return generate(ast);
}

const PARSING = { sourceType: "module", configFile: false, babelrc: false, parserOpts: { errorRecovery: false } };
const generate = (ast) => transformFromAstSync(ast, null, { configFile: false, babelrc: false, comments: true, compact: false }).code;

/** The text of the game's own scripts in `folder` that can be in the widget, by path. */
export function ownScripts(folder) {
    const isOwn = (path) => /\.jsx?$/.test(path) && !/\.test\.js$|^(?:look|design|models|sounds)[\\/]/.test(path);
    return Object.fromEntries(readdirSync(folder, { recursive: true }).filter(isOwn).sort().map((path) => [path, readFileSync(join(folder, path), "utf8")]));
}

/**
 * Stops the build when the game's own code (`files`: its text by path) names something that this file leaves out of
 * three.js without a trace. Whatever a stand-in replaces throws by itself.
 */
export function checkSources(files) {
    // `anisotropy` is a texture's too; a material's needs a MeshPhysicalMaterial
    const words = [...OFF_PROPERTIES.filter((name) => name !== "anisotropy"), "MeshPhysicalMaterial", "logarithmicDepthBuffer", "reversedDepthBuffer", "clippingPlanes", "FogExp2", "SpotLight", "RectAreaLight", "SunLight", "LightProbe", "BasicShadowMap", "VSMShadowMap", "Data3DTexture", ...OFF_TONES, ...OFF.keys()];
    const word = new RegExp(`\\b(?:${words.join("|")})\\b`);
    for (const [path, text] of Object.entries(files)) {
        const [found] = text.match(word) ?? [];
        if (found) throw new Error(`${path} uses ${found}, which trim.mjs leaves out of three.js: take it off the lists there`);
    }
}

/** The esbuild plugin that bundles three.js from its sources, one copy for the game in `folder` and its libraries, without what the game does not need. */
export function trimPlugin(folder) {
    return {
        name: "trim",
        setup(b) {
            let sources;
            b.onStart(async () => {
                const files = ownScripts(folder);
                checkSources(files);
                const { ShaderChunk } = await import("three/src/renderers/shaders/ShaderChunk.js");
                const shaderLib = shaderLibSource();
                const others = [shaderLib, readThree("extras/PMREMGenerator.js"), readThree("renderers/webgl/WebGLProgram.js"), readFileSync(postprocessingFile, "utf8"), ...Object.values(files)].join("\n");
                const chunks = `export const ShaderChunk = ${JSON.stringify(trimChunks(ShaderChunk, others), null, 1)};`;
                const changed = Object.entries(CHANGES).map(([path, changes]) => [path, changedSource(path, changes)]);
                sources = { ...STAND_INS, ...Object.fromEntries(changed), "renderers/shaders/ShaderLib.js": shaderLib, "renderers/shaders/ShaderChunk.js": chunks };
            });
            b.onResolve({ filter: /^three$/ }, () => ({ path: threeFile, sideEffects: false }));
            b.onLoad({ filter: /[\\/]three[\\/]src[\\/].*\.js$/ }, ({ path }) => {
                const contents = sources[path.replaceAll("\\", "/").split("/three/src/")[1]];
                return contents && { contents, resolveDir: dirname(path) };
            });
            b.onLoad({ filter: /[\\/]postprocessing[\\/]build[\\/]index\.js$/ }, () => ({ contents: postprocessingSource() }));
            b.onLoad({ filter: /[\\/]three-mesh-bvh[\\/]src[\\/]utils[\\/]ExtensionUtilities\.js$/ }, ({ path }) => ({ contents: RAYCAST, resolveDir: dirname(path) }));
        },
    };
}

/* ---- the finished bundle ----------------------------------------------------------------------------- */

const isShader = (text) => /\bgl_(?:Position|FragColor)\b|\bvoid main|#include <|#ifn?def |\b(?:uniform|varying|attribute) (?:\w+ )?\w+ \w+|\bvec[234]\(|\bvec[234] \w+ =/.test(text);

/** Trims the shaders among the strings and templates of `ast`. */
function trimShaders(ast) {
    t.traverseFast(ast, (node) => {
        if (t.isStringLiteral(node) && node.value.includes("\n") && isShader(node.value)) {
            node.value = trimShader(node.value).text;
            delete node.extra;
        } else if (t.isTemplateLiteral(node) && isShader(node.quasis.map((piece) => piece.value.cooked).join("0"))) {
            let inside = "";
            for (const { value } of node.quasis) {
                const trimmed = trimShader(value.cooked, inside);
                // what is put into a comment stays, and would then stand in the open
                if (trimmed.inside && node.quasis.at(-1).value !== value && inside !== trimmed.inside) throw new Error("a shader has a value inside a comment: " + value.cooked.slice(-80));
                inside = trimmed.inside;
                value.cooked = trimmed.text;
                value.raw = trimmed.text.replace(/\\|`|\$\{/g, "\\$&");
            }
        }
    });
}

/** The literal that `node` is, as { value }, or null for anything else. */
function literalOf(node) {
    if (t.isIdentifier(node, { name: "undefined" })) return { value: undefined };
    if (t.isNullLiteral(node)) return { value: null };
    if (t.isBooleanLiteral(node) || t.isNumericLiteral(node)) return { value: node.value };
    return null;
}

const COMPARE = {
    "===": (a, b) => a === b,
    "!==": (a, b) => a !== b,
    ">": (a, b) => a > b,
    "<": (a, b) => a < b,
    ">=": (a, b) => a >= b,
    "<=": (a, b) => a <= b,
};

/** Whether leaving out `node` leaves out nothing that happens. */
function isIdle(node) {
    if (t.isMemberExpression(node)) return !node.computed && isIdle(node.object);
    if (t.isUnaryExpression(node, { operator: "!" })) return isIdle(node.argument);
    if (t.isBinaryExpression(node) || t.isLogicalExpression(node)) return isIdle(node.left) && isIdle(node.right);
    return t.isIdentifier(node) || t.isLiteral(node) || t.isThisExpression(node);
}

/** Whether a `var` in `node` could be the only place that declares a name used elsewhere. */
function hasVar(node) {
    let has = false;
    if (node) t.traverseFast(node, (inner) => void (has ||= t.isVariableDeclaration(inner, { kind: "var" })));
    return has;
}

/**
 * Goes through `node` from the inside out. `change(node, parent, key)` returns what takes the place of a node, null to take it
 * out of its list, or undefined to leave it.
 */
function rewrite(node, change, parent = null, key = "") {
    for (const name of t.VISITOR_KEYS[node.type]) {
        const child = node[name];
        if (Array.isArray(child)) {
            let isShorter = false;
            for (let i = 0; i < child.length; i++) {
                if (!child[i]) continue;
                const changed = rewrite(child[i], change, node, name);
                if (changed === null) isShorter = true;
                child[i] = changed ?? GONE;
            }
            // in place: `body` is asked for by others
            if (isShorter) child.splice(0, child.length, ...child.filter((each) => each !== GONE));
        } else if (child) node[name] = rewrite(child, change, node, name) ?? (name === "alternate" ? null : t.emptyStatement());
    }
    const changed = change(node, parent, key);
    if (changed) t.inheritLeadingComments(changed, node);
    return changed === undefined ? node : changed;
}
const GONE = {};

/** What is left of `node`, or undefined for all of it, once the literals in it have been compared and asked. */
function folded(node) {
    if (t.isUnaryExpression(node, { operator: "!" })) {
        const literal = literalOf(node.argument);
        return literal ? t.booleanLiteral(!literal.value) : undefined;
    }
    if (t.isBinaryExpression(node) && COMPARE[node.operator]) {
        const [left, right] = [literalOf(node.left), literalOf(node.right)];
        return left && right ? t.booleanLiteral(COMPARE[node.operator](left.value, right.value)) : undefined;
    }
    if (t.isLogicalExpression(node) && node.operator !== "??") {
        const left = literalOf(node.left);
        if (left) return !!left.value === (node.operator === "||") ? node.left : node.right;
    }
    if (t.isConditionalExpression(node) || t.isIfStatement(node)) {
        node.test = condition(node.test);
        const test = literalOf(node.test);
        if (!test || (t.isIfStatement(node) && hasVar(node))) return undefined;
        return (test.value ? node.consequent : node.alternate) ?? null;
    }
    return undefined;
}

/** The condition `node` where only yes or no counts: there a literal on the right decides too. */
function condition(node) {
    if (!t.isLogicalExpression(node) || node.operator === "??") return node;
    node.left = condition(node.left);
    node.right = condition(node.right);
    const whole = folded(node);
    if (whole) return whole;
    const right = literalOf(node.right);
    if (!right) return node;
    const isOr = node.operator === "||";
    if (!!right.value !== isOr) return node.left;
    return isIdle(node.left) ? t.booleanLiteral(isOr) : node;
}

const yesNoOrNumber = (value) => (typeof value === "number" ? t.numericLiteral(value) : value === undefined ? t.identifier("undefined") : t.booleanLiteral(value));

/** Puts the literals that variables of the libraries always hold in their places. Returns whether there were any. */
function spreadLiterals(ast) {
    let isChanged = false;
    const files = new Map(statementsByFile(ast).map(({ node, file }) => [node, file]));
    traverse(ast, {
        Statement(path) {
            if (files.has(path.node) && !isLibrary(files.get(path.node))) path.skip();
        },
        VariableDeclaration({ node, scope }) {
            for (const { id, init } of node.declarations) {
                const binding = init && t.isIdentifier(id) && (t.isBooleanLiteral(init) || t.isIdentifier(init, { name: "undefined" })) ? scope.getBinding(id.name) : null;
                if (!binding?.constant) continue;
                for (const { container, key, parent } of binding.referencePaths) {
                    if (container[key]?.name !== id.name) continue;
                    if (parent.shorthand) parent.shorthand = false;
                    container[key] = t.cloneNode(init);
                    isChanged = true;
                }
            }
        },
    });
    return isChanged;
}

/** All kinds of things that three.js can tell apart by a property such as `isSprite`. */
function threeFlags() {
    const flags = new Set();
    for (const file of readdirSync(dirname(threeFile), { recursive: true })) {
        if (!file.endsWith(".js")) continue;
        for (const [, flag] of readFileSync(join(dirname(threeFile), file), "utf8").matchAll(/\.(is[A-Z]\w*) = true/g)) flags.add(flag);
    }
    return flags;
}

/** The statements of the bundle, with the file each comes from: esbuild names it in a comment before the first. */
function statementsByFile(ast) {
    const { body } = ast.program.body[0].expression.callee.body;
    let file = "";
    return body.map((node) => {
        for (const { value } of node.leadingComments ?? []) if (/^ \S+\.\w+$|^ [\w-]+:/.test(value)) file = value.trim();
        return { node, file };
    });
}

const isLibrary = (file) => /node_modules\/(?:three|postprocessing|three-mesh-bvh)\/(?!.*node_modules)/.test(file);

/** What the renderer asks its own variables, and the answer. */
const SETTLED = [
    [/^material\d*$/, OFF_PROPERTIES, false],
    [/^parameters\d*$/, [...OFF_PROPERTIES, ...OFF_PARAMETERS, ...OFF_MAPS], false],
    [/^parameters\d*$/, NONE_OF, 0],
    [/^xr$/, ["enabled", "isPresenting"], false],
    // nothing is smoothed by drawing it several times (see addPostprocessing in board/post.js)
    [/^renderTarget\d*$/, ["samples"], 0],
    [/^transmissiveObjects$/, ["length"], 0],
];

/** Answers what the renderer asks about the features in OFF_PROPERTIES and the like. */
function dropFeatures(ast) {
    const isReset = (node) => t.isCallExpression(node.expression) && node.expression.callee.object?.name === "array" && node.expression.arguments.length === 1 && literalOf(node.expression.arguments[0]);
    for (const { node: statement, file } of statementsByFile(ast)) {
        if (!file.includes("/three/src/renderers/")) continue;
        rewrite(statement, (node, parent, key) => {
            if (t.isMemberExpression(node) && !node.computed && t.isIdentifier(node.object) && !isTarget(parent, key)) {
                const settled = SETTLED.find(([name, properties]) => name.test(node.object.name) && properties.includes(node.property.name));
                if (settled) return yesNoOrNumber(settled[2]);
                // a point light throws by itself when it should cast shadows (see STAND_INS)
                if (node.property.name === "isPointLight" && file.endsWith("/WebGLShadowMap.js")) return yesNoOrNumber(false);
            }
            // nothing is cut off by a plane
            if (t.isBinaryExpression(node) && t.isIdentifier(node.left, { name: "_clippingEnabled" })) return yesNoOrNumber(false);
            if (t.isBinaryExpression(node) && t.isIdentifier(node.left, { name: "_outputBufferType" })) return yesNoOrNumber(node.operator === "===");
            if (t.isVariableDeclarator(node) && /^parameters\d*$/.test(node.id.name) && t.isObjectExpression(node.init)) {
                const off = SETTLED.flatMap(([name, properties]) => (name.test(node.id.name) ? properties : []));
                node.init.properties = node.init.properties.filter((property) => !off.includes(property.key?.name));
            }
            // a program's key need not hold what is the same for all of them
            if (t.isExpressionStatement(node) && isReset(node)) return null;
            // the lines of a shader's beginning: those left out are empty
            if (t.isArrayExpression(node)) node.elements = node.elements.filter((element) => !t.isStringLiteral(element, { value: "" }));
            return folded(node);
        });
    }
}

/** Drops the uniforms of three.js's own materials that no shader has any more, and what fills them. */
function dropUniforms(ast) {
    let shaders = "";
    t.traverseFast(ast, (node) => {
        if (t.isStringLiteral(node)) shaders += node.value + "\n";
        else if (t.isTemplateElement(node)) shaders += node.value.cooked + "\n";
    });
    const words = new Set(shaders.match(/\w+/g));
    const isUniform = (node) => t.isObjectProperty(node) && !node.computed && t.isIdentifier(node.key) && t.isObjectExpression(node.value) && node.value.properties.some(({ key }) => key?.name === "value");
    const lists = [];
    const gone = new Set();
    const statements = statementsByFile(ast);
    for (const { node, file } of statements) {
        if (!/\/shaders\/(?:UniformsLib|ShaderLib)\.js$/.test(file)) continue;
        t.traverseFast(node, (inner) => {
            if (!t.isObjectExpression(inner) || !inner.properties.some(isUniform)) return;
            lists.push(inner);
            for (const property of inner.properties) if (isUniform(property) && !words.has(property.key.name)) gone.add(property.key.name);
        });
    }
    /** The uniform that a statement fills: uniforms.spotLights.value = ... */
    const filled = (node) => {
        const { expression } = node;
        const target = t.isAssignmentExpression(expression) ? expression.left : null;
        const uniform = t.isMemberExpression(target) && target.property.name === "value" ? target.object : null;
        return t.isMemberExpression(uniform) && uniform.object.name === "uniforms" && !uniform.computed ? uniform.property.name : null;
    };
    const three = statements.filter(({ file }) => file.includes("/three/src/"));
    /** How often each is named elsewhere: those stay. */
    const uses = {};
    for (const { node: statement } of three) {
        rewrite(statement, (node) => {
            if (t.isMemberExpression(node) && !node.computed && /uniforms$/i.test(node.object.name ?? node.object.property?.name)) uses[node.property.name] = (uses[node.property.name] ?? 0) + 1;
            else if (t.isExpressionStatement(node) && filled(node)) uses[filled(node)]--;
        });
    }
    for (const name of gone) if (uses[name]) gone.delete(name);
    for (const { node: statement } of three) rewrite(statement, (node) => (t.isExpressionStatement(node) && gone.has(filled(node)) ? null : undefined));
    for (const list of lists) list.properties = list.properties.filter((property) => !(isUniform(property) && gone.has(property.key.name)));
}

/** Whether what `parent` has as `key` is written to, deleted or called, not read. */
const isTarget = (parent, key) => (t.isAssignmentExpression(parent) && key === "left") || t.isUpdateExpression(parent) || t.isUnaryExpression(parent, { operator: "delete" }) || (t.isCallExpression(parent) && key === "callee") || (t.isMemberExpression(parent) && key === "object");

/** Answers "is this a ...?" where nothing in the bundle makes one, and "is it set to ...?" where nothing sets it to that. Returns whether there were any. */
function dropIdleQuestions(ast, flags) {
    const made = new Set();
    /** three.js's constants that are more than compared with. */
    const [constants, used] = [new Set(), new Set()];
    for (const { node, file } of statementsByFile(ast)) if (file.endsWith("/three/src/constants.js") && t.isVariableDeclaration(node)) for (const { id } of node.declarations) constants.add(id.name);
    const see = (node, parent, key) => {
        if (t.isAssignmentExpression(node) && t.isMemberExpression(node.left)) made.add(node.left.property.name);
        else if (t.isObjectMember(node) || t.isClassMethod(node) || t.isClassProperty(node)) made.add(node.key.name);
        else if (t.isStringLiteral(node)) made.add(node.value);
        else if (t.isIdentifier(node) && constants.has(node.name)) {
            const isCompared = (t.isBinaryExpression(parent) && /^[!=]==?$/.test(parent.operator)) || (t.isSwitchCase(parent) && key === "test") || (t.isObjectProperty(parent) && parent.computed && key === "key");
            const isElse = (t.isVariableDeclarator(parent) && key === "id") || (!parent.computed && (key === "property" || key === "key"));
            if (!isCompared && !isElse) used.add(node.name);
        }
    };
    rewrite(ast.program, see);
    const isUnset = (node) => t.isIdentifier(node) && constants.has(node.name) && !used.has(node.name);
    let isChanged = false;
    const answer = (value) => {
        isChanged = true;
        return yesNoOrNumber(value);
    };
    rewrite(ast.program, (node, parent, key) => {
        if (t.isMemberExpression(node) && !node.computed && flags.has(node.property.name) && (!made.has(node.property.name) || OFF_FLAGS.includes(node.property.name)) && !isTarget(parent, key)) return answer(undefined);
        if (t.isBinaryExpression(node) && COMPARE[node.operator] && (isUnset(node.right) ? isIdle(node.left) : isUnset(node.left) && isIdle(node.right))) return answer(node.operator === "!==");
        if (t.isObjectProperty(node) && node.computed && isUnset(node.key)) return null;
        if (t.isSwitchStatement(node)) {
            node.cases = node.cases.filter(({ test, consequent }, i) => {
                const before = node.cases[i - 1]?.consequent.at(-1);
                const isOwn = !consequent.length || i === 0 || t.isBreakStatement(before) || t.isReturnStatement(before) || t.isThrowStatement(before);
                return !(isUnset(test) && isOwn);
            });
        }
        const left = folded(node);
        if (left !== undefined) isChanged = true;
        return left;
    });
    return isChanged;
}

/** What JavaScript and the browser call by themselves. */
const CALLED_FROM_OUTSIDE = ["constructor", "toString", "valueOf", "handleEvent", "then", "next", "return", "throw"];

const isFunction = (node) => t.isFunctionExpression(node) || t.isArrowFunctionExpression(node);

/**
 * Drops the functions, classes and methods of the libraries that nothing uses, going by their names: whatever has the name of
 * something that is used stays. `names` are those that count as used from outside the bundle. Returns whether there were any.
 */
function dropUnused(ast, names) {
    /** What can go, each with what it names: { name, isBinding, parent, used, bindings, list, node }. */
    const units = [];
    const { body } = ast.program.body[0].expression.callee.body;
    const everything = { isUsed: true, used: new Set(names), bindings: new Set() };
    const unitOf = (node, list, isLibrary, parent) => {
        const add = (name, isBinding) => {
            const unit = { name, isBinding, parent, list, node, used: new Set(), bindings: new Set(), isUsed: false };
            units.push(unit);
            return unit;
        };
        if (!isLibrary) return null;
        if (t.isClassMethod(node) && !node.computed && node.kind !== "constructor" && t.isIdentifier(node.key)) return add(node.key.name, false);
        if (t.isFunctionDeclaration(node)) return add(node.id.name, true);
        if (t.isVariableDeclaration(node) && node.declarations.length === 1) {
            const [{ id, init }] = node.declarations;
            // these packages say that loading them has no effect, so the value of a name that nobody uses is not missed
            if (t.isIdentifier(id) && (list === body || isFunction(init) || t.isClassExpression(init) || t.isIdentifier(init))) return add(id.name, true);
        }
        if (t.isExpressionStatement(node) && t.isAssignmentExpression(node.expression, { operator: "=" }) && t.isMemberExpression(node.expression.left) && !node.expression.left.computed) {
            const { left, right } = node.expression;
            // this.clear = function () {}
            if (t.isThisExpression(left.object) && isFunction(right)) return add(left.property.name, false);
            if (t.isMemberExpression(left.object) && left.object.property.name === "prototype" && t.isIdentifier(left.object.object)) {
                // _Vector3.prototype.isVector3 = true
                if (isIdle(right)) return add(left.object.object.name, true);
                // OrientedBox.prototype.update = /* @__PURE__ */ (function () { return function () {}; })()
                return add(left.property.name, false);
            }
        }
        return null;
    };
    const walk = (node, unit, isLibrary) => {
        if (t.isIdentifier(node)) return void unit.bindings.add(node.name);
        if (t.isStringLiteral(node)) {
            if (/^[\w$.]+$/.test(node.value)) for (const word of node.value.split(".")) unit.used.add(word);
            return;
        }
        for (const key of t.VISITOR_KEYS[node.type]) {
            const child = node[key];
            if (!child) continue;
            const isName = (key === "property" || key === "key") && !node.computed;
            if (Array.isArray(child)) {
                for (const each of child) if (each) walk(each, unitOf(each, child, isLibrary, unit) ?? unit, isLibrary);
            } else if (!isName || t.isStringLiteral(child)) walk(child, unit, isLibrary);
            // a method is no use of its own name
            else if (!t.isClassMethod(node) && !(unit.node?.expression?.left === node && !unit.isBinding)) unit.used.add(child.name);
        }
    };
    for (const { node, file } of statementsByFile(ast)) walk(node, unitOf(node, body, isLibrary(file), null) ?? everything, isLibrary(file));

    for (let isGrowing = true; isGrowing; ) {
        isGrowing = false;
        for (const unit of units) {
            if (unit.isUsed || (unit.parent && !unit.parent.isUsed) || !(unit.isBinding ? everything.bindings : everything.used).has(unit.name)) continue;
            isGrowing = unit.isUsed = true;
            for (const name of unit.used) everything.used.add(name);
            for (const name of unit.bindings) everything.bindings.add(name);
        }
    }
    const gone = units.filter((unit) => !unit.isUsed && (!unit.parent || unit.parent.isUsed));
    const lists = new Map();
    for (const { list, node } of gone) lists.set(list, (lists.get(list) ?? new Set()).add(node));
    for (const [list, nodes] of lists) {
        // the comment that says where the next statements come from
        for (const [i, node] of list.entries()) if (nodes.has(node) && node.leadingComments && list[i + 1]) (list[i + 1].leadingComments ??= []).unshift(...node.leadingComments);
        list.splice(0, list.length, ...list.filter((node) => !nodes.has(node)));
    }
    return gone.length > 0;
}

/** The words in the scripts that measure and film the widget: they use the board's three.js from outside. */
export function toolNames(folder) {
    const isTool = (path) => /^(?:look|flat)[\\/].*\.m?js$|^anim[\\/]film-page\.js$|^[\w-]+\.mjs$/.test(path) && !/^trim\.mjs$|\.test\.js$/.test(path);
    const text = readdirSync(folder, { recursive: true }).filter(isTool).map((path) => readFileSync(join(folder, path), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "")).join("\n");
    return new Set(text.match(/[\w$]+/g));
}

/**
 * The bundle `code` without what the game never uses of its libraries. `names` are those that something outside of it uses.
 *
 * @param {string} code esbuild's output, before it is minified
 * @param {Iterable<string>} names
 */
export function trimBundle(code, names) {
    const ast = parseSync(code, { ...PARSING, sourceType: "script" });
    const flags = new Set([...threeFlags(), ...OFF_FLAGS]);
    dropFeatures(ast);
    for (let isChanged = true; isChanged; ) {
        traverse.cache.clear();
        isChanged = dropIdleQuestions(ast, flags);
        if (spreadLiterals(ast)) isChanged = true;
        if (dropUnused(ast, [...names, ...CALLED_FROM_OUTSIDE])) isChanged = true;
    }
    dropUniforms(ast);
    trimShaders(ast);
    return generate(ast);
}
