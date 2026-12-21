import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import CommunityPage from '../src/pages/CommunityPage.vue'
import TemplateWorkbenchPage from '../src/pages/TemplateWorkbenchPage.vue'
import { community } from '../src/api/community'
import { api, ApiError } from '../src/api/client'
import { workspace } from '../src/api/workspace'
import { workbench } from '../src/api/workbench'
import type { Template } from '../src/api/types'
import templateJson from '../../templates/poster-fresh-v1.json'

vi.mock('../src/api/community', () => ({ community: { list: vi.fn(), detail: vi.fn(), copy: vi.fn() } }))
vi.mock('../src/api/workspace', () => ({ workspace: { me: vi.fn() } }))
vi.mock('../src/api/workbench', () => ({ workbench: { drafts: vi.fn(), published: vi.fn(), draft: vi.fn(), queue: vi.fn(), save: vi.fn() } }))
vi.mock('../src/api/client', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/api/client')>()
  return { ...actual, ensureSession: vi.fn().mockResolvedValue({ expiresAt: '2026-12-02T00:00:00Z' }),
    api: { ...actual.api, templates: vi.fn() } }
})

const wrappers: VueWrapper[] = []
const template = templateJson as Template
const publication = { id: 'draft-publication', version: 1, name: '社区模板', scenario: 'poster' as const,
  style: 'fresh' as const, thumbnailUrl: '/thumb.png', publishedAt: '2026-12-01T00:00:00Z',
  copyPolicy: 'members' as const, publisherDisplayName: '发布者' }
function draft(id: string, name: string) {
  return { id, version: 1, status: 'draft' as const, sourceTemplateId: template.id,
    document: { ...template, name }, grid: null, reviewComment: '', publicationId: null,
    createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' }
}
const a = draft('draft-a', '草稿甲')
const b = draft('draft-b', '草稿乙')

beforeEach(() => {
  vi.resetAllMocks()
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true, value(this: HTMLDialogElement) { this.open = true }
  })
  vi.mocked(community.list).mockResolvedValue({ items: [publication], total: 1 })
  vi.mocked(community.detail).mockResolvedValue({ ...publication, document: template })
  vi.mocked(workspace.me).mockResolvedValue({ account: { id: 'audit-user', role: 'user' },
    verificationMode: 'development', anonymousTaskCount: 0 } as Awaited<ReturnType<typeof workspace.me>>)
  vi.mocked(api.templates).mockResolvedValue({ items: [{ ...publication, id: template.id }] })
  vi.mocked(workbench.drafts).mockResolvedValue({ items: [a, b] } as Awaited<ReturnType<typeof workbench.drafts>>)
  vi.mocked(workbench.published).mockResolvedValue({ items: [], total: 0 })
  vi.mocked(workbench.draft).mockImplementation(async id => (id === a.id ? a : b) as Awaited<ReturnType<typeof workbench.draft>>)
})
afterEach(() => { wrappers.splice(0).forEach(wrapper => wrapper.unmount()) })

async function setup(component: typeof CommunityPage | typeof TemplateWorkbenchPage, url: string) {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/community', name: 'Community', component: component === CommunityPage ? component : { template: '<div />' } },
    { path: '/templates-workbench', name: 'TemplateWorkbench', component: component === TemplateWorkbenchPage ? component : { template: '<div />' } },
    { path: '/account', component: { template: '<div />' } }
  ] })
  await router.push(url)
  await router.isReady()
  const wrapper = mount(RouterView, { global: { plugins: [router] } })
  wrappers.push(wrapper)
  await flushPromises()
  return { wrapper, router }
}
async function click(wrapper: VueWrapper, text: string) {
  const button = wrapper.findAll('button').find(value => value.text().includes(text))
  expect(button, `button ${text}`).toBeTruthy()
  await button!.trigger('click')
  await flushPromises()
}

describe('community and workbench regressions', () => {
  it('follows query navigation while the workbench stays mounted', async () => {
    const { wrapper, router } = await setup(TemplateWorkbenchPage, '/templates-workbench?draftId=draft-a')
    await router.push({ query: { draftId: b.id } })
    await flushPromises()
    expect(wrapper.get('.draft-item.selected').text()).toContain('草稿乙')
    expect(wrapper.get('.workbench-editor-title h2').text()).toBe('草稿乙')
    router.back()
    await flushPromises()
    expect(wrapper.get('.workbench-editor-title h2').text()).toBe('草稿甲')
    router.forward()
    await flushPromises()
    expect(wrapper.get('.workbench-editor-title h2').text()).toBe('草稿乙')
  })

  it('keeps unsaved edits on the original draft and saves its version', async () => {
    const { wrapper, router } = await setup(TemplateWorkbenchPage, '/templates-workbench?draftId=draft-a')
    const name = wrapper.get('.workbench-settings input')
    await name.setValue('草稿甲修改')
    await router.push({ query: { draftId: b.id } })
    expect(router.currentRoute.value.query.draftId).toBe(a.id)
    expect((name.element as HTMLInputElement).value).toBe('草稿甲修改')
    expect(workbench.save).not.toHaveBeenCalled()
    vi.mocked(workbench.save).mockResolvedValue({ ...a, version: 2, document: { ...a.document, name: '草稿甲修改' } } as Awaited<ReturnType<typeof workbench.save>>)
    await click(wrapper, '保存模板')
    expect(workbench.save).toHaveBeenCalledWith(a.id, 1, expect.objectContaining({ name: '草稿甲修改' }), null)
  })

  it('ignores a delayed draft response after the route switches', async () => {
    let resolveA!: (value: Awaited<ReturnType<typeof workbench.draft>>) => void
    vi.mocked(workbench.draft).mockImplementationOnce(() => new Promise(resolve => { resolveA = resolve }))
    const { wrapper, router } = await setup(TemplateWorkbenchPage, '/templates-workbench?draftId=draft-a')
    await router.push({ query: { draftId: b.id } })
    await flushPromises()
    resolveA(a as Awaited<ReturnType<typeof workbench.draft>>)
    await flushPromises()
    expect(wrapper.get('.workbench-editor-title h2').text()).toBe('草稿乙')
  })

  it('keeps the selected draft after refreshing the workbench list', async () => {
    const { wrapper, router } = await setup(TemplateWorkbenchPage, '/templates-workbench?draftId=draft-a')
    expect(wrapper.get('.workbench-editor-title h2').text()).toBe('草稿甲')
    await click(wrapper, '草稿乙')
    expect(wrapper.get('.workbench-editor-title h2').text()).toBe('草稿乙')
    expect(router.currentRoute.value.query.draftId).toBe(b.id)
    await click(wrapper, '刷新列表')
    expect(wrapper.get('.workbench-editor-title h2').text()).toBe('草稿乙')
    expect(workbench.draft).toHaveBeenCalledTimes(2)
  })

  it('retries the linked draft when the initial read fails', async () => {
    vi.mocked(workbench.draft).mockRejectedValueOnce(new ApiError(503, 'HTTP_ERROR', '草稿暂时无法读取'))
    const { wrapper } = await setup(TemplateWorkbenchPage, '/templates-workbench?draftId=draft-a')
    expect(wrapper.text()).toContain('草稿暂时无法读取')
    await click(wrapper, '重新连接与加载')
    expect(wrapper.get('.workbench-editor-title h2').text()).toBe('草稿甲')
  })

  it('does not reinterpret an account ban as a publisher view-only policy', async () => {
    vi.mocked(workspace.me).mockRejectedValue(new ApiError(403, 'ACCOUNT_BANNED', '账号已停用'))
    const { wrapper } = await setup(CommunityPage, '/community')
    await wrapper.get('.community-card').trigger('click')
    await flushPromises()
    await click(wrapper, '复制到我的工作台')
    expect(wrapper.text()).toContain('账号已停用')
    expect(wrapper.text()).not.toContain('发布者仅开放浏览')
    expect(community.copy).not.toHaveBeenCalled()
  })

  it('marks a template as view-only on COPY_FORBIDDEN', async () => {
    vi.mocked(community.copy).mockRejectedValueOnce(new ApiError(403, 'COPY_FORBIDDEN', '该模板仅可浏览'))
    const { wrapper } = await setup(CommunityPage, '/community')
    await wrapper.get('.community-card').trigger('click')
    await flushPromises()
    await click(wrapper, '复制到我的工作台')
    expect(wrapper.text()).toContain('发布者仅开放浏览')
    expect(wrapper.findAll('button').some(button => button.text().includes('复制到我的工作台'))).toBe(false)
  })

  it('prompts for login on a copy 401 without changing the template policy', async () => {
    vi.mocked(community.copy).mockRejectedValueOnce(new ApiError(401, 'LOGIN_REQUIRED', '请登录'))
    const { wrapper } = await setup(CommunityPage, '/community')
    await wrapper.get('.community-card').trigger('click')
    await flushPromises()
    await click(wrapper, '复制到我的工作台')
    expect(wrapper.get('a[href="/account"]').text()).toBe('登录账号')
    expect(wrapper.text()).not.toContain('发布者仅开放浏览')
  })

  it('reuses the created copy if navigation is blocked and starts a new copy after success', async () => {
    vi.mocked(community.copy).mockResolvedValue({ id: 'private-copy', version: 1, status: 'draft',
      sourceTemplateId: publication.id, document: template } as Awaited<ReturnType<typeof community.copy>>)
    const { wrapper, router } = await setup(CommunityPage, '/community')
    const unblock = router.beforeEach(to => to.name === 'TemplateWorkbench' ? false : undefined)
    await wrapper.get('.community-card').trigger('click')
    await flushPromises()
    await click(wrapper, '复制到我的工作台')
    expect(wrapper.text()).toContain('副本已创建，工作台未打开')
    unblock()
    await click(wrapper, '重试复制')
    expect(vi.mocked(community.copy).mock.calls[1]).toEqual(vi.mocked(community.copy).mock.calls[0])
    expect(router.currentRoute.value.query.draftId).toBe('private-copy')
    await router.push('/community')
    await flushPromises()
    await wrapper.get('.community-card').trigger('click')
    await flushPromises()
    await click(wrapper, '复制到我的工作台')
    expect(vi.mocked(community.copy).mock.calls[2]?.[2]).not.toBe(vi.mocked(community.copy).mock.calls[0]?.[2])
  })

  it('preserves request body and idempotency key when retrying an interrupted copy', async () => {
    vi.mocked(community.copy).mockRejectedValueOnce(new ApiError(0, 'NETWORK_ERROR', '网络中断'))
      .mockResolvedValueOnce({ id: 'private-copy', version: 1, status: 'draft',
        sourceTemplateId: publication.id, document: template } as Awaited<ReturnType<typeof community.copy>>)
    const { wrapper, router } = await setup(CommunityPage, '/community')
    await wrapper.get('.community-card').trigger('click')
    await flushPromises()
    await click(wrapper, '复制到我的工作台')
    await click(wrapper, '重试复制')
    expect(community.copy).toHaveBeenCalledTimes(2)
    expect(vi.mocked(community.copy).mock.calls[1]).toEqual(vi.mocked(community.copy).mock.calls[0])
    expect(router.currentRoute.value.query.draftId).toBe('private-copy')
  })
})
