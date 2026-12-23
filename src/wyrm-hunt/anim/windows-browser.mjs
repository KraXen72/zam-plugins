// Opens a page in Windows' own Edge from WSL. Chromium inside WSL cannot reach the graphics card
// and draws the valley at about a frame a second; Edge on Windows can. WSL cannot connect to a
// port on Windows, but Windows can open one here, so the page fetches the calls it should make
// from a small server and posts back their results (see film-page.js).
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";

const EDGE = "/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
/** How long a page may take to load the models and stand the board up, in milliseconds. */
const START_TIMEOUT = 120000;

export const hasWindowsBrowser = () => existsSync("/proc/sys/fs/binfmt_misc/WSLInterop") && existsSync(EDGE);

function bodyOf(request) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        request.on("data", (chunk) => chunks.push(chunk));
        request.on("end", () => resolve(Buffer.concat(chunks).toString()));
        request.on("error", reject);
    });
}

/**
 * Opens the HTML file at `file` with `query` as its address's query. Returns the page as an object
 * whose `call(name, ...args)` runs its window[name], and a function that closes it. One page at a
 * time: Edge hardly runs the tabs behind the first.
 */
export async function openInWindows(file, query) {
    const waiting = [];
    let running = null;
    let asking = null;
    let isClosed = false;

    /** Hands the page, once it asks for work, the next call, or tells it to close. */
    const hand = () => {
        if (!asking || (!waiting.length && !isClosed)) return;
        running = waiting.shift() ?? null;
        asking.end(JSON.stringify(running && { name: running.name, args: running.args }));
        asking = null;
    };
    const call = (name, ...args) =>
        new Promise((resolve, reject) => {
            waiting.push({ name, args, resolve, reject });
            hand();
        });

    const server = createServer(async (request, response) => {
        const { pathname } = new URL(request.url, "http://localhost");
        if (pathname === "/") return response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(readFileSync(file));
        if (pathname === "/next") {
            asking = response;
            return hand();
        }
        if (pathname === "/result") {
            const { value, error } = JSON.parse(await bodyOf(request));
            const { resolve, reject } = running;
            response.end();
            return error ? reject(new Error(error)) : resolve(value);
        }
        response.writeHead(404).end();
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

    const { port } = server.address();
    const profile = `C:\\Windows\\Temp\\wyrm-film-${port}`;
    const edge = spawn(EDGE, ["--headless=new", `--user-data-dir=${profile}`, "--no-first-run", "--ignore-gpu-blocklist", `http://localhost:${port}/?${query}`], { stdio: "ignore" });
    const close = () => {
        isClosed = true;
        hand();
        server.close();
        edge.kill();
    };

    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("Edge did not open the film page in time")), START_TIMEOUT).unref());
    try {
        await Promise.race([call("listScenes"), timeout]);
    } catch (error) {
        close();
        throw error;
    }
    return { page: { call }, close };
}
