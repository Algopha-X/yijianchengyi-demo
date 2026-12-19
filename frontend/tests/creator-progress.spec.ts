import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { expect, it, vi } from 'vitest'
import CreatorProgress from '../src/components/CreatorProgress.vue'
import type { Job } from '../src/api/types'

it('shows elapsed wait instead of a fixed analysis percentage and releases the timer', async () => {
  vi.useFakeTimers()
  const job: Job = {
    id: 'job', taskId: 'task', kind: 'analyze', revision: 1, status: 'running',
    stage: 'classifying', progress: 10, error: null, result: null,
    createdAt: '2026-12-19T10:00:00Z', startedAt: null, finishedAt: null,
  }
  const wrapper = mount(CreatorProgress, { props: { job, label: '正在理解内容', waitLong: false } })
  try {
    vi.advanceTimersByTime(61000)
    await nextTick()
    expect(wrapper.text()).toContain('已等待 61 秒')
    expect(wrapper.text()).not.toContain('10%')
    await wrapper.setProps({ job: { ...job, kind: 'render', progress: 50 }, label: '正在排版出图' })
    expect(wrapper.text()).toContain('50%')
  } finally {
    wrapper.unmount()
    const pending = vi.getTimerCount()
    vi.useRealTimers()
    expect(pending).toBe(0)
  }
})
