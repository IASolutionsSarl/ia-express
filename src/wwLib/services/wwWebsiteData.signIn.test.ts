import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import wwWebsiteData from './wwWebsiteData.js';

const mocks = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('@/helpers/loadEditor.js', () => ({ default: vi.fn() }));
vi.mock('@/_manager/helpers/projectIdentifier', () => ({ getProjectIdentifierFromHostname: () => 'project' }));
vi.mock('@/_manager/services/newApi', () => ({
    default: {
        projects: { load: mocks.load },
        ai: { getQueriesHistory: async () => [] },
        sourceCodes: { getWwObjectBases: async () => [] },
    },
}));

const EDITOR_URL = 'https://shop-editor.example.test/?mcpPublish=production&mcpPlan=plan';
let location: { href: string; hostname: string; replace: ReturnType<typeof vi.fn> };

const open = async (framed: boolean, status: number, code: string) => {
    const editorWindow: Record<string, unknown> = { location };
    editorWindow.parent = framed ? {} : editorWindow;
    vi.stubGlobal('window', editorWindow);
    mocks.load.mockRejectedValue({ response: { status, data: { code } } });
    await wwWebsiteData.init();
};

beforeEach(() => {
    vi.stubEnv('VITE_APP_DASHBOARD_URL', 'https://dashboard.example.test');
    location = { href: EDITOR_URL, hostname: 'shop-editor.example.test', replace: vi.fn() };
    vi.stubGlobal('wwLib', {
        wwWebsiteData,
        wwLog: { error: vi.fn() },
        getFrontWindow: () => ({}),
        getEditorRouter: () => ({ currentRoute: { value: { params: {} } } }),
        store: { websiteData: { setFullDesign: vi.fn() }, editorUIState: { setEditorLoading: vi.fn() } },
    });
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

it.each(['BAD_CREDENTIALS', 'TOKEN_EXPIRED'])('comes back to the page asked for after the sign-in (%s)', async code => {
    await open(false, 401, code);
    expect(location.replace.mock.calls).toEqual([
        [`https://dashboard.example.test/sign-in?redirectUrl=${encodeURIComponent(EDITOR_URL)}`],
    ]);
});

it('leaves the editor shown in ChatGPT to the renewal of its session', async () => {
    await open(true, 401, 'BAD_CREDENTIALS');
    expect(location.replace).not.toHaveBeenCalled();
});

it('goes to the dashboard for a project the user cannot open', async () => {
    await open(false, 403, 'FORBIDDEN');
    expect(location.replace).toHaveBeenCalledWith('https://dashboard.example.test');
});
