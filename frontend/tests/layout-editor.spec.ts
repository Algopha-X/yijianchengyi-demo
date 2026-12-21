import { defineComponent, nextTick, reactive, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../src/api/client'
import type { FieldKey, Fields, Task, Template } from '../src/api/types'
import LayoutEditor from '../src/components/LayoutEditor.vue'
import templateJson from '../../templates/poster-modern-v1.json'
import articleTemplateJson from '../../templates/article-image-modern-v2.json'

vi.mock('../src/api/client', () => ({
  api: {
    layout: vi.fn(),
    saveLayout: vi.fn(),
  },
  errorText: (error: Error) => error.message,
}))

const template = templateJson as Template
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const originalFields: Fields = {
  title: '秋日读书会',
  subtitle: '一起分享阅读故事',
  body: '带上一本喜欢的书。',
  time: '11月20日 14:00',
  location: '图书馆一楼',
  organizer: '校园阅读社',
}
const task = {
  id: 'task-layout-1',
  templateId: template.id,
  revision: 1,
} as Task

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

function mountEditor(imagePresent = false) {
  const Harness = defineComponent({
    components: { LayoutEditor },
    setup() {
      const fields = reactive<Fields>({ ...originalFields })
      const hasImage = ref(imagePresent)
      return {
        fields,
        task,
        hasImage,
        setImagePresent(value: boolean) { hasImage.value = value },
        setField(key: FieldKey, value: string) { fields[key] = value },
        setMainTime(event: Event) { fields.time = (event.target as HTMLInputElement).value },
        setMainTitle(event: Event) { fields.title = (event.target as HTMLInputElement).value },
        flush: async () => task,
      }
    },
    template: `
      <LayoutEditor
        :task="task"
        :fields="fields"
        :image-present="hasImage"
        :dirty="fields.title !== '秋日读书会'"
        :busy="false"
        :flush="flush"
        @field-change="setField"
      />
      <input class="main-form-time" :value="fields.time" @input="setMainTime" />
      <input class="main-form-title" :value="fields.title" @input="setMainTitle" />
    `,
  })
  return mount(Harness)
}

function mountSwitchableEditor(initialTask: Task = task) {
  const Harness = defineComponent({
    components: { LayoutEditor },
    setup() {
      const fields = reactive<Fields>({ ...originalFields })
      const currentTask = ref<Task>(initialTask)
      const hasImage = ref(false)
      const saved = ref<unknown[]>([])
      const flush = ref<() => Promise<Task>>(async () => currentTask.value)
      return {
        fields,
        currentTask,
        hasImage,
        saved,
        flush,
        setImagePresent(value: boolean) { hasImage.value = value },
        setField(key: FieldKey, value: string) { fields[key] = value },
        setMainTime(event: Event) { fields.time = (event.target as HTMLInputElement).value },
        setMainTitle(event: Event) { fields.title = (event.target as HTMLInputElement).value },
        switchTask(value: Task) { currentTask.value = value },
        setFlush(value: () => Promise<Task>) { flush.value = value },
        onSaved(result: unknown) { saved.value.push(result) },
      }
    },
    template: `
      <LayoutEditor
        :task="currentTask"
        :fields="fields"
        :image-present="hasImage"
        :dirty="fields.title !== '秋日读书会'"
        :busy="false"
        :flush="flush"
        @field-change="setField"
        @saved="onSaved"
      />
      <input class="main-form-time" :value="fields.time" @input="setMainTime" />
      <input class="main-form-title" :value="fields.title" @input="setMainTitle" />
    `,
  })
  return mount(Harness, { attachTo: document.body })
}

describe('layout editor', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.layout).mockResolvedValue({
      revision: 1,
      document: clone(template),
      customized: false,
    })
    vi.mocked(api.saveLayout).mockImplementation(async (_id, payload) => {
      const document = clone(template)
      document.fields.title.align = payload.fields?.title?.align || 'left'
      return {
        task: { ...task, revision: 2 },
        document,
        customized: true,
      }
    })
  })

  it('edits text, undoes it, and saves style edits against the latest revision', async () => {
    const wrapper = mountEditor()
    await flushPromises()
    const details = wrapper.get('details')
    ;(details.element as HTMLDetailsElement).open = true

    await wrapper.get('#layout-text').setValue('新的标题')
    expect((wrapper.vm as unknown as { fields: Fields }).fields.title).toBe('新的标题')
    await wrapper.get('button[title^="撤销"]').trigger('click')
    expect((wrapper.vm as unknown as { fields: Fields }).fields.title).toBe('秋日读书会')

    await wrapper.get('#layout-text').setValue('新的标题')
    const center = wrapper.findAll('.segmented-control button').find(button => button.text() === '居中')!
    await center.trigger('click')
    await wrapper.get('.layout-save-actions .primary').trigger('click')
    await flushPromises()

    expect(api.saveLayout).toHaveBeenCalledWith('task-layout-1', {
      expectedRevision: 1,
      fields: {
        title: { align: 'center' },
      },
      imageSlot: undefined,
    })
    expect(wrapper.text()).toContain('文字与排版已保存')
    wrapper.unmount()
  })

  it('does not overwrite newer main-form content when undoing a style edit', async () => {
    const wrapper = mountEditor()
    await flushPromises()
    ;(wrapper.get('details').element as HTMLDetailsElement).open = true

    const center = wrapper.findAll('.segmented-control button').find(button => button.text() === '居中')!
    await center.trigger('click')
    await wrapper.get('.main-form-time').setValue('后来在主表单修改的新时间')
    await nextTick()

    await wrapper.get('button[title^="撤销"]').trigger('click')
    expect((wrapper.vm as unknown as { fields: Fields }).fields.time).toBe('后来在主表单修改的新时间')
    expect(wrapper.get('.layout-map-text').attributes('style')).toContain('text-align: left')

    await center.trigger('click')
    const shortcut = new KeyboardEvent('keydown', {
      key: 'z',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    wrapper.get('.main-form-time').element.dispatchEvent(shortcut)
    expect(shortcut.defaultPrevented).toBe(false)
    expect(wrapper.get('.layout-map-text').attributes('style')).toContain('text-align: center')
    wrapper.unmount()
  })

  it('uses the image-present body box in the editor map', async () => {
    const wrapper = mountEditor()
    await flushPromises()

    const bodyBox = wrapper.findAll('.layout-map-field')[2]
    expect(bodyBox.attributes('style')).toContain('top: 38.194')
    ;(wrapper.vm as unknown as { setImagePresent: (value: boolean) => void }).setImagePresent(true)
    await nextTick()
    expect(bodyBox.attributes('style')).toContain('top: 67.5%')
    expect(bodyBox.attributes('style')).not.toContain('top: 38.194')
    ;(wrapper.vm as unknown as { setImagePresent: (value: boolean) => void }).setImagePresent(false)
    await nextTick()
    expect(bodyBox.attributes('style')).toContain('top: 38.194')
    wrapper.unmount()
  })

  it('saves an image-present text position without replacing the image slot box', async () => {
    const wrapper = mountEditor(true)
    await flushPromises()
    await wrapper.get('#layout-object').setValue('body')
    const coordinates = wrapper.findAll('.layout-coordinates input')
    await coordinates[1].setValue('1000')
    await wrapper.get('.layout-save-actions .primary').trigger('click')
    await flushPromises()

    expect(api.saveLayout).toHaveBeenCalledWith('task-layout-1', {
      expectedRevision: 1,
      fields: {
        body: { box: { x: 88, y: 1000, width: 904, height: 190 } },
      },
      imageSlot: undefined,
    })
    wrapper.unmount()
  })

  it('keeps the image slot unchanged through the no-image/add/move/remove/re-add cycle', async () => {
    const wrapper = mountEditor()
    await flushPromises()
    const bodyBox = wrapper.findAll('.layout-map-field')[2]
    const imageBox = wrapper.get('.image-map-box')
    const imageStyleBefore = imageBox.attributes('style')
    expect(bodyBox.attributes('style')).toContain('top: 38.194')

    const harness = wrapper.vm as unknown as { setImagePresent: (value: boolean) => void }
    harness.setImagePresent(true)
    await nextTick()
    expect(bodyBox.attributes('style')).toContain('top: 67.5%')

    await wrapper.get('#layout-object').setValue('body')
    await wrapper.findAll('.layout-coordinates input')[1].setValue('1000')
    expect(bodyBox.attributes('style')).toContain('top: 69.444')
    expect(imageBox.attributes('style')).toBe(imageStyleBefore)

    harness.setImagePresent(false)
    await nextTick()
    expect(bodyBox.attributes('style')).toContain('top: 69.444')
    expect(imageBox.attributes('style')).toBe(imageStyleBefore)

    harness.setImagePresent(true)
    await nextTick()
    expect(bodyBox.attributes('style')).toContain('top: 69.444')
    expect(imageBox.attributes('style')).toBe(imageStyleBefore)

    await wrapper.get('.layout-save-actions .primary').trigger('click')
    await flushPromises()
    expect(api.saveLayout).toHaveBeenCalledWith('task-layout-1', {
      expectedRevision: 1,
      fields: {
        body: { box: { x: 88, y: 1000, width: 904, height: 190 } },
      },
      imageSlot: undefined,
    })
    wrapper.unmount()
  })

  it('keeps landscape article-image text placement inside its canvas without rewriting the image slot', async () => {
    const articleTemplate = clone(articleTemplateJson) as Template
    vi.mocked(api.layout).mockResolvedValue({
      revision: 1,
      document: articleTemplate,
      customized: false,
    })
    const wrapper = mountEditor(true)
    await flushPromises()
    const bodyBox = wrapper.findAll('.layout-map-field')[2]
    expect(bodyBox.attributes('style')).toContain('top: 49.185')
    await wrapper.get('#layout-object').setValue('body')
    await wrapper.findAll('.layout-coordinates input')[1].setValue('420')
    await wrapper.get('.layout-save-actions .primary').trigger('click')
    await flushPromises()

    expect(api.saveLayout).toHaveBeenCalledWith('task-layout-1', {
      expectedRevision: 1,
      fields: {
        body: { box: { x: 550, y: 420, width: 580, height: 145 } },
      },
      imageSlot: undefined,
    })
    wrapper.unmount()
  })

  it('ignores a late successful layout load after another task is ready', async () => {
    const oldLoad = deferred<Awaited<ReturnType<typeof api.layout>>>()
    const nextLoad = deferred<Awaited<ReturnType<typeof api.layout>>>()
    vi.mocked(api.layout).mockImplementation(id => id === 'task-layout-a' ? oldLoad.promise : nextLoad.promise)
    const wrapper = mountSwitchableEditor({ ...task, id: 'task-layout-a' })
    await nextTick()
    ;(wrapper.vm as unknown as { switchTask: (value: Task) => void }).switchTask({
      ...task,
      id: 'task-layout-b',
      templateId: 'poster-fresh-v1',
      revision: 3,
    })
    await nextTick()

    const nextDocument = clone(template)
    nextDocument.fields.title.align = 'right'
    nextDocument.fields.title.fontSize = 71
    nextLoad.resolve({ revision: 3, document: nextDocument, customized: true })
    await flushPromises()
    ;(wrapper.get('details').element as HTMLDetailsElement).open = true
    const center = wrapper.findAll('.segmented-control button').find(button => button.text() === '居中')!
    await center.trigger('click')

    const oldDocument = clone(template)
    oldDocument.fields.title.align = 'left'
    oldDocument.fields.title.fontSize = 42
    oldLoad.resolve({ revision: 1, document: oldDocument, customized: false })
    await flushPromises()

    expect(wrapper.get('.layout-map-text').attributes('style')).toContain('text-align: center')
    expect(wrapper.get('.layout-map-text').attributes('style')).toContain('font-weight: 700')
    expect((wrapper.get('button[title^="撤销"]').element as HTMLButtonElement).disabled).toBe(false)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('ignores a late failed layout load after another task is ready', async () => {
    const oldLoad = deferred<Awaited<ReturnType<typeof api.layout>>>()
    const nextLoad = deferred<Awaited<ReturnType<typeof api.layout>>>()
    vi.mocked(api.layout).mockImplementation(id => id === 'task-layout-a' ? oldLoad.promise : nextLoad.promise)
    const wrapper = mountSwitchableEditor({ ...task, id: 'task-layout-a' })
    await nextTick()
    ;(wrapper.vm as unknown as { switchTask: (value: Task) => void }).switchTask({
      ...task,
      id: 'task-layout-b',
      templateId: 'poster-fresh-v1',
      revision: 3,
    })
    await nextTick()
    const nextDocument = clone(template)
    nextDocument.fields.title.align = 'right'
    nextLoad.resolve({ revision: 3, document: nextDocument, customized: true })
    await flushPromises()
    ;(wrapper.get('details').element as HTMLDetailsElement).open = true
    const center = wrapper.findAll('.segmented-control button').find(button => button.text() === '居中')!
    await center.trigger('click')

    oldLoad.reject(new Error('旧作品读取失败'))
    await flushPromises()

    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get('.layout-map-text').attributes('style')).toContain('text-align: center')
    expect((wrapper.get('button[title^="撤销"]').element as HTMLButtonElement).disabled).toBe(false)
    wrapper.unmount()
  })

  it('ignores a late successful save and leaves the new task editable', async () => {
    vi.mocked(api.layout).mockImplementation(async id => {
      const document = clone(template)
      document.fields.title.align = id === 'task-layout-b' ? 'right' : 'left'
      return { revision: id === 'task-layout-b' ? 3 : 1, document, customized: id === 'task-layout-b' }
    })
    const oldSave = deferred<Awaited<ReturnType<typeof api.saveLayout>>>()
    vi.mocked(api.saveLayout).mockReturnValue(oldSave.promise)
    const wrapper = mountSwitchableEditor({ ...task, id: 'task-layout-a' })
    await flushPromises()
    ;(wrapper.get('details').element as HTMLDetailsElement).open = true
    const center = wrapper.findAll('.segmented-control button').find(button => button.text() === '居中')!
    await center.trigger('click')
    await wrapper.get('.layout-save-actions .primary').trigger('click')
    await flushPromises()
    expect(api.saveLayout).toHaveBeenCalledWith('task-layout-a', expect.objectContaining({ expectedRevision: 1 }))

    ;(wrapper.vm as unknown as { switchTask: (value: Task) => void }).switchTask({
      ...task,
      id: 'task-layout-b',
      templateId: 'poster-fresh-v1',
      revision: 3,
    })
    await flushPromises()
    expect((wrapper.get('fieldset').element as HTMLFieldSetElement).disabled).toBe(false)

    const oldDocument = clone(template)
    oldDocument.fields.title.align = 'center'
    oldSave.resolve({
      task: { ...task, id: 'task-layout-a', revision: 2 },
      document: oldDocument,
      customized: true,
    })
    await flushPromises()

    expect(wrapper.get('.layout-map-text').attributes('style')).toContain('text-align: right')
    expect(wrapper.find('.layout-notice').exists()).toBe(false)
    expect((wrapper.vm as unknown as { saved: unknown[] }).saved).toHaveLength(0)
    wrapper.unmount()
  })

  it('ignores a late failed save without showing an error on the new task', async () => {
    const oldSave = deferred<Awaited<ReturnType<typeof api.saveLayout>>>()
    vi.mocked(api.saveLayout).mockReturnValue(oldSave.promise)
    const wrapper = mountSwitchableEditor({ ...task, id: 'task-layout-a' })
    await flushPromises()
    ;(wrapper.get('details').element as HTMLDetailsElement).open = true
    const center = wrapper.findAll('.segmented-control button').find(button => button.text() === '居中')!
    await center.trigger('click')
    await wrapper.get('.layout-save-actions .primary').trigger('click')
    await flushPromises()

    ;(wrapper.vm as unknown as { switchTask: (value: Task) => void }).switchTask({
      ...task,
      id: 'task-layout-b',
      templateId: 'poster-fresh-v1',
      revision: 3,
    })
    await flushPromises()
    expect((wrapper.get('fieldset').element as HTMLFieldSetElement).disabled).toBe(false)

    oldSave.reject(new Error('旧作品保存失败'))
    await flushPromises()

    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect((wrapper.get('fieldset').element as HTMLFieldSetElement).disabled).toBe(false)
    expect((wrapper.vm as unknown as { saved: unknown[] }).saved).toHaveLength(0)
    wrapper.unmount()
  })

  it('does not send the old task save after switching while the draft flush is pending', async () => {
    const pendingFlush = deferred<Task>()
    const wrapper = mountSwitchableEditor({ ...task, id: 'task-layout-a' })
    await flushPromises()
    ;(wrapper.get('details').element as HTMLDetailsElement).open = true
    ;(wrapper.vm as unknown as { setFlush: (value: () => Promise<Task>) => void }).setFlush(() => pendingFlush.promise)
    const center = wrapper.findAll('.segmented-control button').find(button => button.text() === '居中')!
    await center.trigger('click')
    await wrapper.get('.layout-save-actions .primary').trigger('click')
    await nextTick()

    ;(wrapper.vm as unknown as { switchTask: (value: Task) => void }).switchTask({
      ...task,
      id: 'task-layout-b',
      templateId: 'poster-fresh-v1',
      revision: 3,
    })
    await flushPromises()
    pendingFlush.resolve({ ...task, id: 'task-layout-a', revision: 1 })
    await flushPromises()

    expect(api.saveLayout).not.toHaveBeenCalled()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect((wrapper.get('fieldset').element as HTMLFieldSetElement).disabled).toBe(false)
    wrapper.unmount()
  })

  it('keeps main-form text when undoing and redoing layout, and keeps native input undo untouched', async () => {
    const wrapper = mountSwitchableEditor()
    await flushPromises()
    ;(wrapper.get('details').element as HTMLDetailsElement).open = true
    const center = wrapper.findAll('.segmented-control button').find(button => button.text() === '居中')!
    await center.trigger('click')
    await wrapper.get('.main-form-title').setValue('主表单后来改的标题')

    const undo = new KeyboardEvent('keydown', {
      key: 'z',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    wrapper.get('#layout-text').element.dispatchEvent(undo)
    await nextTick()
    expect(undo.defaultPrevented).toBe(true)
    expect((wrapper.vm as unknown as { fields: Fields }).fields.title).toBe('主表单后来改的标题')
    expect(wrapper.get('.layout-map-text').attributes('style')).toContain('text-align: left')

    const redo = new KeyboardEvent('keydown', {
      key: 'z',
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    })
    wrapper.get('#layout-text').element.dispatchEvent(redo)
    await nextTick()
    expect(redo.defaultPrevented).toBe(true)
    expect((wrapper.vm as unknown as { fields: Fields }).fields.title).toBe('主表单后来改的标题')
    expect(wrapper.get('.layout-map-text').attributes('style')).toContain('text-align: center')

    const native = new KeyboardEvent('keydown', {
      key: 'z',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    wrapper.get('.main-form-title').element.dispatchEvent(native)
    expect(native.defaultPrevented).toBe(false)
    wrapper.unmount()
  })

  it('undoes text and later layout independently in reverse edit order', async () => {
    const wrapper = mountSwitchableEditor()
    await flushPromises()
    ;(wrapper.get('details').element as HTMLDetailsElement).open = true
    await wrapper.get('#layout-text').setValue('先在编辑器改的标题')
    const right = wrapper.findAll('.segmented-control button').find(button => button.text() === '右对齐')!
    await right.trigger('click')
    await wrapper.get('.layout-size-range').setValue('100')

    const undo = () => wrapper.get('#layout-text').element.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'z',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    }))
    undo()
    await nextTick()
    expect((wrapper.get('.layout-size-range').element as HTMLInputElement).value).toBe('86')
    expect(wrapper.get('.layout-map-text').attributes('style')).toContain('text-align: right')
    undo()
    await nextTick()
    expect(wrapper.get('.layout-map-text').attributes('style')).toContain('text-align: left')
    expect((wrapper.vm as unknown as { fields: Fields }).fields.title).toBe('先在编辑器改的标题')
    undo()
    await nextTick()
    expect((wrapper.vm as unknown as { fields: Fields }).fields.title).toBe('秋日读书会')
    expect(wrapper.get('.layout-map-text').attributes('style')).toContain('text-align: left')
    expect((wrapper.get('.layout-size-range').element as HTMLInputElement).value).toBe('86')
    wrapper.unmount()
  })

  it('resets template styles without replacing the user-edited text', async () => {
    vi.mocked(api.layout).mockResolvedValue({
      revision: 4,
      document: clone(template),
      customized: true,
    })
    vi.mocked(api.saveLayout).mockResolvedValue({
      task: { ...task, revision: 5 },
      document: clone(template),
      customized: false,
    })
    const wrapper = mountSwitchableEditor({ ...task, revision: 4 })
    await flushPromises()
    ;(wrapper.get('details').element as HTMLDetailsElement).open = true
    await wrapper.get('#layout-text').setValue('用户改过的标题仍在')
    await wrapper.get('.layout-save-actions .text-button').trigger('click')
    await flushPromises()

    expect(api.saveLayout).toHaveBeenCalledWith('task-layout-1', {
      expectedRevision: 4,
      reset: true,
    })
    expect((wrapper.vm as unknown as { fields: Fields }).fields.title).toBe('用户改过的标题仍在')
    expect((wrapper.get('#layout-text').element as HTMLTextAreaElement).value).toBe('用户改过的标题仍在')
    expect(wrapper.text()).toContain('已恢复模板默认样式，文字内容保持不变。')
    wrapper.unmount()
  })
})
