export class ApiError extends Error {
    status;
    errors;
    constructor(message, status, errors = []) {
        super(message);
        this.name = 'ApiError';
        this.status = status;
        this.errors = errors;
    }
}
export function serverUnreachable(error) {
    return error instanceof ApiError && (error.status === 0 || error.status === 502 || error.status === 504);
}
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 10000;
function parse(text) {
    if (text === '')
        return undefined;
    try {
        return JSON.parse(text);
    }
    catch {
        return text;
    }
}
function fieldErrors(data) {
    if (typeof data !== 'object' || data === null || !('errors' in data) || !Array.isArray(data.errors))
        return [];
    return data.errors.filter((e) => typeof e === 'object' && e !== null && typeof e.path === 'string' && typeof e.message === 'string');
}
function errorMessage(data, response) {
    if (typeof data === 'object' && data !== null && 'error' in data && typeof data.error === 'string')
        return data.error;
    return `${response.status} ${response.statusText}`.trim();
}
async function request(method, path, body) {
    const init = body === undefined ? { method } : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
    let response;
    try {
        response = await fetch(path, init);
    }
    catch (error) {
        throw new ApiError(error instanceof Error ? error.message : String(error), 0);
    }
    const data = parse(await response.text());
    if (!response.ok)
        throw new ApiError(errorMessage(data, response), response.status, fieldErrors(data));
    return data;
}
const buildPath = (id) => `/api/builds/${encodeURIComponent(id)}`;
export function isoUrl(id) {
    return `${buildPath(id)}/iso`;
}
export function bootFileUrl(id, file) {
    return `${buildPath(id)}/boot/${file}`;
}
function eventsUrl(id) {
    const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
    return `${scheme}://${window.location.host}${buildPath(id)}/events`;
}
function subscribe(id, onEvent, onStatus) {
    let socket;
    let timer;
    let attempt = 0;
    let stopped = false;
    const connect = () => {
        const ws = new WebSocket(eventsUrl(id));
        socket = ws;
        ws.onopen = () => {
            attempt = 0;
            onStatus?.('open');
        };
        ws.onmessage = (message) => {
            const event = parse(String(message.data));
            if (typeof event === 'object' && event !== null && 'type' in event)
                onEvent(event);
        };
        ws.onclose = () => {
            if (stopped || socket !== ws)
                return;
            onStatus?.('reconnecting');
            const delay = Math.min(RECONNECT_BASE_MS * 2 ** attempt, RECONNECT_MAX_MS);
            attempt += 1;
            timer = setTimeout(connect, delay);
        };
    };
    connect();
    return () => {
        stopped = true;
        if (timer !== undefined)
            clearTimeout(timer);
        socket?.close();
    };
}
export const api = {
    async validate(bp) {
        try {
            await request('POST', '/api/blueprint/validate', bp);
            return [];
        }
        catch (error) {
            if (error instanceof ApiError && error.status === 400)
                return error.errors;
            throw error;
        }
    },
    preview: (bp) => request('POST', '/api/blueprint/preview', bp),
    searchPackages: (q, release) => request('GET', `/api/packages?q=${encodeURIComponent(q)}&release=${encodeURIComponent(release)}`),
    createBuild: (bp) => request('POST', '/api/builds', bp),
    getBuild: (id) => request('GET', buildPath(id)),
    listBuilds: () => request('GET', '/api/builds'),
    async deleteBuild(id) {
        await request('DELETE', buildPath(id));
    },
    async cancelBuild(id) {
        await request('POST', `${buildPath(id)}/cancel`);
    },
    doctor: () => request('GET', '/api/doctor'),
    subscribe,
};
