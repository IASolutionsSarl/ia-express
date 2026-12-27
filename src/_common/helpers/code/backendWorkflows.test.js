import '@/pinia/domainFixtures.test-support';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { flushHistory, requestWithOptionalSSE, resolveCanvasTestParameters, variableValues } = vi.hoisted(() => ({
    flushHistory: vi.fn(),
    requestWithOptionalSSE: vi.fn(),
    resolveCanvasTestParameters: vi.fn(),
    variableValues: {},
}));

vi.mock('@/_manager/use/requestCanvasTask', () => ({ resolveCanvasTestParameters }));

vi.mock('@/wwLib/servicesManager/wwEditorHistory', () => ({
    default: {
        flushHistory,
    },
}));

vi.mock('@/pinia/variables.js', () => ({
    useVariablesStore: () => ({
        values: variableValues,
    }),
}));

vi.mock('@/_common/helpers/code/editorRequests.ts', async importOriginal => {
    const actual = await importOriginal();
    return {
        ...actual,
        requestWithOptionalSSE,
    };
});

// The editor window can't evaluate formulas (assertCanvasExecution): a bound value reaching getValue fails the test.
vi.mock('./customCode.js', () => {
    return {
        getValue: vi.fn(value => {
            if (value?.__wwtype) throw new Error('This operation requires the project canvas.');
            return value;
        }),
    };
});

vi.mock('./workflows.js', () => ({
    convertErrorToObject: vi.fn(error => error),
}));

describe('testBackendWorkflow', () => {
    beforeEach(() => {
        flushHistory.mockReset();
        flushHistory.mockResolvedValue();
        requestWithOptionalSSE.mockReset();
        requestWithOptionalSSE.mockResolvedValue({ ok: true });
        resolveCanvasTestParameters.mockReset();
        resolveCanvasTestParameters.mockImplementation(async bindings =>
            Object.fromEntries(Object.keys(bindings).map(name => [name, ['text']]))
        );

        for (const key of Object.keys(variableValues)) {
            delete variableValues[key];
        }

        globalThis.localStorage = {
            getItem: vi.fn(() => 'true'),
        };
        globalThis.FileList = class FileList {};

        wwLib.$pinia = {};
        wwLib.$socket = { id: 'socket-id' };
        wwLib.$store.dispatch = vi.fn();
        wwLib.$store.getters['manager/getUser'] = { id: 'user-id' };
    });

    it('builds a multipart body for resolved component file variables', async () => {
        const { testBackendWorkflow } = await import('./backendWorkflows.js');
        const variableId = '6dfba0de-6b09-4f59-8915-1f4822808c92-value';
        const file = new File(['pdf-content'], 'document.pdf', {
            type: 'application/pdf',
            lastModified: 1,
        });

        file.id = 'file-123';
        file.mimeType = file.type;
        variableValues[variableId] = [file];

        await testBackendWorkflow(
            {
                id: '2decfb46-5c48-45a6-9d6b-279aa144b5b8',
                trigger: 'ww-api',
                meta: {
                    method: 'POST',
                    path: '/weweb-storage-file-upload',
                },
                parameters: {
                    file: {
                        name: 'file',
                        type: 'file',
                        multiple: false,
                    },
                },
            },
            { file: variableId },
            { isTest: false },
            {}
        );

        expect(requestWithOptionalSSE).toHaveBeenCalledTimes(1);

        const [{ requestOptions }] = requestWithOptionalSSE.mock.calls[0];

        expect(requestOptions.body).toBeInstanceOf(FormData);
        expect(requestOptions.body.get('fileParam-file')).toBe(file);
    });

    it('computes bound test values in the canvas and keeps plain ones as they are (WW-7497)', async () => {
        const { testBackendWorkflow } = await import('./backendWorkflows.js');

        await testBackendWorkflow(
            {
                id: 'dfc24ef3-10de-466a-a279-7ca25f08d630',
                trigger: 'ww-api',
                meta: {
                    method: 'POST',
                    path: '/create-workflow-variable',
                },
                parameters: [
                    { name: 'Text', type: 'array' },
                    { name: 'Nested', type: 'object' },
                    { name: 'Plain', type: 'text' },
                ],
            },
            {
                Text: { __wwtype: 'f', code: '["text"]' },
                Nested: { ids: [{ __wwtype: 'js', code: 'return 1' }] },
                Plain: 'hello',
            },
            { isTest: true, headers: { Authorization: 'fixture-app', 'X-Optional': null } },
            {}
        );

        expect(resolveCanvasTestParameters).toHaveBeenCalledTimes(1);
        expect(resolveCanvasTestParameters).toHaveBeenCalledWith({
            Text: { __wwtype: 'f', code: '["text"]' },
            Nested: { ids: [{ __wwtype: 'js', code: 'return 1' }] },
        });
        const [{ requestOptions }] = requestWithOptionalSSE.mock.calls[0];

        expect(JSON.parse(decodeURIComponent(requestOptions.headers['X-Canvas-Workflow-Headers']))).toEqual({
            Authorization: 'fixture-app',
        });
        expect(requestOptions.headers.Authorization).toBeUndefined();
        expect(requestOptions.body).toEqual({
            Text: ['text'],
            Nested: ['text'],
            Plain: 'hello',
        });
    });

    it('does not ask the canvas when no test value is bound', async () => {
        const { testBackendWorkflow } = await import('./backendWorkflows.js');

        await testBackendWorkflow(
            {
                id: 'plain-workflow',
                trigger: 'ww-api',
                meta: { method: 'POST', path: '/plain' },
                parameters: [{ name: 'Plain', type: 'text' }],
            },
            { Plain: 'hello' },
            { isTest: true },
            {}
        );

        expect(resolveCanvasTestParameters).not.toHaveBeenCalled();
        expect(requestWithOptionalSSE.mock.calls[0][0].requestOptions.body).toEqual({ Plain: 'hello' });
    });

    it('reports a bound test value the canvas cannot compute without sending the request', async () => {
        const { testBackendWorkflow } = await import('./backendWorkflows.js');
        const setWorkflowLoadingStatus = vi.fn();
        const setWorkflowActionResult = vi.fn();
        wwLib.store.manager.setWorkflowLoadingStatus = setWorkflowLoadingStatus;
        wwLib.store.data.setWorkflowActionResult = setWorkflowActionResult;
        wwLib.$store.getters['data/getWorkflowResults'] = () => ({});
        resolveCanvasTestParameters.mockRejectedValue(
            new Error('The test value of "group" could not be computed: variables.unknown is not defined')
        );

        const { error } = await testBackendWorkflow(
            {
                id: 'failing-workflow',
                trigger: 'ww-api',
                meta: { method: 'POST', path: '/failing' },
                parameters: [{ name: 'group', type: 'text' }],
                actions: { first: { id: 'first' } },
                firstAction: 'first',
            },
            { group: { __wwtype: 'f', code: 'variables.unknown' } },
            { isTest: true },
            {}
        );

        expect(error.message).toBe('The test value of "group" could not be computed: variables.unknown is not defined');
        expect(requestWithOptionalSSE).not.toHaveBeenCalled();
        expect(setWorkflowActionResult).toHaveBeenCalledWith(
            expect.objectContaining({ workflowId: 'failing-workflow', actionId: 'first' })
        );
        expect(setWorkflowLoadingStatus).toHaveBeenLastCalledWith({ workflowId: 'failing-workflow', value: false });
    });

    it('uses /api and handles SSE for legacy stream requests', async () => {
        const { testBackendWorkflow } = await import('./backendWorkflows.js');

        globalThis.localStorage.getItem = vi.fn(() => 'false');
        globalThis.window = { location: { origin: 'https://example.weweb.io' } };

        await testBackendWorkflow(
            {
                id: 'stream-workflow',
                trigger: 'ww-api',
                meta: {
                    method: 'POST',
                    path: '/stream-workflow',
                },
                parameters: {},
            },
            {},
            { __wwstream: true },
            {}
        );

        const [{ url, stream }] = requestWithOptionalSSE.mock.calls[0];

        expect(url).toBe('https://example.weweb.io//api/stream-workflow');
        expect(stream).toBe(true);
    });

    it('adds the missing leading slash to an endpoint path, like the published app', async () => {
        const { testBackendWorkflow } = await import('./backendWorkflows.js');

        globalThis.localStorage.getItem = vi.fn(() => 'false');
        globalThis.window = { location: { origin: 'https://example.weweb.io' } };

        await testBackendWorkflow(
            {
                id: 'no-leading-slash-workflow',
                trigger: 'ww-api',
                meta: {
                    method: 'POST',
                    path: 'student-profile-update',
                },
                parameters: {},
            },
            {},
            { isTest: true },
            {}
        );

        const [{ url }] = requestWithOptionalSSE.mock.calls[0];

        expect(url).toBe('https://example.weweb.io//api/student-profile-update');
    });
});
