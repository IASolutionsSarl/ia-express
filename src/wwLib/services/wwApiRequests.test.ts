import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ embed: false }));
vi.mock('@/_manager/services/chatgptEmbed.js', () => ({
    isEmbedSession: () => session.embed,
    endEmbedSession: vi.fn(),
}));

import wwApiRequests from './wwApiRequests.js';

const EDITOR_URL = 'https://project-editor.example.test/page-id?mcpPublish=production';
const unauthorized = Object.assign(new Error('401'), { response: { status: 401 } });
const run = () => (wwApiRequests as any)._runRequest({ method: 'GET', url: 'design/project' });

beforeEach(() => {
    vi.stubEnv('VITE_APP_DASHBOARD_URL', 'https://dashboard.example.test');
    vi.stubGlobal('window', { location: { href: EDITOR_URL } });
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

it('sends an expired session to sign-in and back to the same page', async () => {
    session.embed = false;
    // One-time codes stay out of the return address
    window.location.href = `${EDITOR_URL}&handoff=secret#wwEmbedCode=secret`;
    vi.stubGlobal('wwAxios', { request: vi.fn().mockRejectedValue(unauthorized) });
    await expect(run()).rejects.toThrow('401');
    expect(window.location.href).toBe(
        `https://dashboard.example.test/sign-in?redirectUrl=${encodeURIComponent(EDITOR_URL)}`
    );
});

it('keeps the ChatGPT frame while its session is renewed', async () => {
    session.embed = true;
    // As the axios interceptor does before the error reaches the caller
    const request = vi.fn(async () => {
        session.embed = false;
        throw unauthorized;
    });
    vi.stubGlobal('wwAxios', { request });
    await expect(run()).rejects.toThrow('401');
    expect(window.location.href).toBe(EDITOR_URL);
});
