import { Bone, Group, MathUtils, Quaternion, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { DRAGON_BODY, Reaction, recoil, recoilTime } from "./reaction.js";

describe("recoil", () => {
    for (const size of [0, 0.5, 1]) {
        const length = recoilTime(size);
        const samples = Array.from({ length: 1000 }, (_, i) => recoil((i / 1000) * length, length));

        it(`of a blow of size ${size} pushes away fast and settles within 0.25 to 0.6 seconds`, () => {
            const peak = samples.indexOf(Math.max(...samples));
            expect(samples[peak]).toBeCloseTo(1, 4);
            expect((peak / 1000) * length).toBeLessThan(0.1);
            expect(length).toBeGreaterThanOrEqual(0.25);
            expect(length).toBeLessThanOrEqual(0.6);
            expect(recoil(length, length)).toBe(0);
            // nothing is left to jump back at the end
            expect(Math.abs(samples.at(-1))).toBeLessThan(0.002);
        });

        it(`of a blow of size ${size} swings back past rest once, a little`, () => {
            const crossings = samples.slice(2).filter((x, i) => x < 0 !== samples[i + 1] < 0);
            expect(crossings).toHaveLength(1);
            expect(Math.min(...samples)).toBeLessThan(-0.05);
            expect(Math.min(...samples)).toBeGreaterThan(-0.25);
        });
    }

    it("does nothing before the blow", () => {
        expect(recoil(-0.1, 0.5)).toBe(0);
        expect(recoil(0, 0.5)).toBe(0);
    });
});

/** The bones of DRAGON_BODY about where the dragon has them in its stance, on a model that stands at (2, 0, 1), turned by `yaw`. */
function dragon(yaw = 0) {
    const model = new Group();
    model.position.set(2, 0, 1);
    model.rotation.y = yaw;
    const bones = {};
    const add = (name, parent, x, y, z) => {
        const bone = new Bone();
        bones[name] = bone;
        (bones[parent] || model).add(bone);
        bone.position.copy(bone.parent.worldToLocal(model.localToWorld(new Vector3(x, y, z))));
        bone.updateMatrixWorld(true);
    };
    model.updateMatrixWorld(true);
    add("Root", null, 0, 0.2, 0.1);
    add("Spine001", "Root", 0, 0.55, -0.57);
    const back = [[0.62, -0.41], [0.7, -0.2], [0.76, 0], [0.82, 0.17], [1.02, 0.2], [1.15, 0.24], [1.24, 0.32], [1.26, 0.44]];
    back.forEach(([y, z], i) => add("Spine00" + (i + 2), "Spine00" + (i + 1), 0, y, z));
    add("SkullControl", "Spine009", 0, 1.26, 0.57);
    for (const [side, s] of [["L", 1], ["R", -1]]) {
        add("Thigh" + side, "Spine001", s * 0.13, 0.51, -0.33);
        add("Shin" + side, "Thigh" + side, s * 0.17, 0.3, -0.42);
        add("Foot" + side, "Shin" + side, s * 0.19, 0.14, -0.32);
        add("Arm" + side, "Spine004", s * 0.21, 0.86, 0.14);
        add("Forearm" + side, "Arm" + side, s * 0.72, 0.84, 0.04);
        add("Claw" + side, "Forearm" + side, s * 0.28, 0.185, 0.55);
        add("Elbow" + side + "001", "Arm" + side, s * 0.72, 0.84, 0.04);
    }
    const places = () => Object.fromEntries(Object.entries(bones).map(([name, bone]) => [name, { p: model.worldToLocal(bone.getWorldPosition(new Vector3())), q: bone.getWorldQuaternion(new Quaternion()) }]));
    /** A point in the model's frame, in the world. */
    const at = (x, y, z) => model.localToWorld(new Vector3(x, y, z));
    return { model, bones, places, at, reaction: new Reaction(model, bones, DRAGON_BODY) };
}

const FEET = ["FootL", "FootR", "ClawL", "ClawR"];

/** Poses `reaction` every 60th of a second for a second and calls `see(places, t)` with where the bones are. */
function play({ reaction, places }, see) {
    for (let t = 0; t <= 1; t += 1 / 60) {
        reaction.release();
        reaction.pose(t);
        see(places(), t);
    }
}

describe("Reaction", () => {
    it("drives the head away from the blow, whichever way the dragon stands", () => {
        for (const yaw of [0, 2.1])
            for (const [x, z] of [[0, 1], [1, 0], [-1, 0], [0, -1]]) {
                const figure = dragon(yaw);
                const rest = figure.places();
                figure.reaction.hit(0, figure.at(x * 3, 0.5, z * 3), 1, 1);
                figure.reaction.pose(0.1);
                const moved = figure.places().SkullControl.p.sub(rest.SkullControl.p);
                expect(moved.x * -x + moved.z * -z).toBeGreaterThan(0.08);
                expect(Math.abs(moved.x * z + moved.z * x)).toBeLessThan(0.02);
            }
    });

    it("turns the head to the side the blow drives it to", () => {
        for (const side of [1, -1]) {
            const figure = dragon();
            figure.reaction.hit(0, figure.at(side * 3, 0.5, 0), 1, 1);
            figure.reaction.pose(0.1);
            const ahead = new Vector3(0, 0, 1).applyQuaternion(figure.places().SkullControl.q);
            expect(ahead.x * -side).toBeGreaterThan(0.2);
        }
    });

    it("turns no bone further than 35 degrees and keeps every foot where it stands, however many blows land", () => {
        for (let k = 0; k < 16; k++) {
            const figure = dragon(0.7);
            const rest = figure.places();
            const spot = figure.at(Math.sin((k * Math.PI) / 8), 0.5, Math.cos((k * Math.PI) / 8));
            for (let n = 0; n < 6; n++) figure.reaction.hit(0.05 * n, spot, 1, 1);
            play(figure, (now) => {
                for (const name of Object.keys(rest)) expect(MathUtils.radToDeg(now[name].q.angleTo(rest[name].q)), name).toBeLessThan(35);
                for (const name of FEET) expect(now[name].p.distanceTo(rest[name].p), name).toBeLessThan(0.01);
            });
        }
    });

    it("lets wrists go along that are off the ground", () => {
        const figure = dragon();
        for (const side of ["L", "R"]) figure.bones["Arm" + side].rotation.x = -1.6;
        const rest = figure.places();
        expect(rest.ClawL.p.y).toBeGreaterThan(0.6);
        figure.reaction.hit(0, figure.at(0, 0.5, 3), 1, 0);
        figure.reaction.pose(0.1);
        const now = figure.places();
        expect(rest.ClawL.p.z - now.ClawL.p.z).toBeGreaterThan(0.05);
        expect(now.FootL.p.distanceTo(rest.FootL.p)).toBeLessThan(0.001);
    });

    it("moves further for a heavier blow, and hardly moves the head for one to the hips", () => {
        const reach = (size, height) => {
            const figure = dragon();
            const rest = figure.places();
            figure.reaction.hit(0, figure.at(3, 0.5, 0), size, height);
            let most = 0;
            play(figure, (now) => (most = Math.max(most, now.SkullControl.q.angleTo(rest.SkullControl.q))));
            return most;
        };
        expect(reach(1, 1)).toBeGreaterThan(1.8 * reach(0.5, 1));
        expect(reach(1, 1)).toBeGreaterThan(1.5 * reach(1, 0));
    });

    it("leaves every bone exactly as the clip had it once the blow has passed", () => {
        const figure = dragon();
        const pose = () => Object.values(figure.bones).map((bone) => [...bone.quaternion.toArray(), ...bone.position.toArray()]);
        const rest = pose();
        figure.reaction.hit(0, figure.at(1, 0.5, 2), 1, 1);
        expect(figure.reaction.isActive(0.3)).toBe(true);
        play(figure, () => {});
        expect(figure.reaction.isActive(0.65)).toBe(false);
        expect(pose()).toEqual(rest);
    });
});
