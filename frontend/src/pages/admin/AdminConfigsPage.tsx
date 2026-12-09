import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { LoaderCircle, Pencil, Plus, RefreshCw, SlidersHorizontal } from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass } from '@/components/common/formFieldClasses'
import { LoadingState } from '@/components/common/LoadingState'
import { SearchField } from '@/components/common/SearchField'
import { SubmitDialogFooter } from '@/components/common/SubmitDialogFooter'
import { FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { useSearchInput } from '@/hooks/useSearchInput'
import { useUrlQueryState } from '@/hooks/useUrlQueryState'
import {
  extractProblemDetails,
  mapProblemFieldErrors,
  type NormalizedProblem,
} from '@/lib/problemDetails'
import { cn } from '@/lib/utils'
import { AdminPageHeader } from '@/pages/admin/components/AdminPageHeader'
import { AdminStateBanner } from '@/pages/admin/components/AdminStateBanner'
import { adminUi } from '@/pages/admin/components/adminUi'
import {
  ALL_PRACTICE_CONFIG_RULES,
  LIVE_PRACTICE_CONFIG_RULES,
  MF01_CONFIG_RULES,
} from '@/pages/admin/mf01ConfigRules'
import { adminService, type SystemConfigItem } from '@/services/admin.service'

const CONFIG_QUERY_DEFAULTS = {
  q: '',
} as const

type ConfigField = 'value' | 'description'
const CONFIG_FIELDS: readonly ConfigField[] = ['value', 'description']

function formatDateTimeVi(raw: string): string {
  const parsed = new Date(raw)
  return Number.isNaN(parsed.getTime()) ? raw : parsed.toLocaleString('vi-VN')
}

export function AdminConfigsPage() {
  const { getString, setParams, resetParams } = useUrlQueryState(CONFIG_QUERY_DEFAULTS)
  const urlQuery = getString('q')

  const searchInput = useSearchInput((nextQuery) => {
    setParams({ q: nextQuery })
  }, urlQuery)

  const [configs, setConfigs] = useState<SystemConfigItem[]>([])
  const [loading, setLoading] = useState(true)
  const [listProblem, setListProblem] = useState<NormalizedProblem | null>(null)
  const [statusMessage, setStatusMessage] = useState('')
  const [isInitializing, setIsInitializing] = useState(false)
  const [isInitializingLive, setIsInitializingLive] = useState(false)
  const requestIdRef = useRef(0)

  const [editConfig, setEditConfig] = useState<SystemConfigItem | null>(null)
  const [configValue, setConfigValue] = useState('')
  const [configDesc, setConfigDesc] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ConfigField, string>>>({})
  const [dialogProblem, setDialogProblem] = useState<NormalizedProblem | null>(null)
  const [isUpdating, setIsUpdating] = useState(false)
  const actionPendingRef = useRef(false)

  const loadConfigs = useCallback(async () => {
    const requestId = ++requestIdRef.current
    setLoading(true)
    setListProblem(null)
    try {
      const data = await adminService.getSystemConfigs()
      if (requestId !== requestIdRef.current) return
      setConfigs(Array.isArray(data) ? data : [])
    } catch (err: unknown) {
      if (requestId !== requestIdRef.current) return
      const parsed = extractProblemDetails(err, 'Không thể tải danh sách cấu hình hệ thống.')
      setListProblem(parsed)
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadConfigs()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      requestIdRef.current += 1
    }
  }, [loadConfigs])

  const missingCanonicalKeys = useMemo(() => {
    return Object.keys(MF01_CONFIG_RULES).filter(
      (key) => !configs.some((item) => item.key === key),
    )
  }, [configs])

  const missingLiveKeys = useMemo(() => {
    return Object.keys(LIVE_PRACTICE_CONFIG_RULES).filter(
      (key) => !configs.some((item) => item.key === key),
    )
  }, [configs])

  const filteredConfigs = useMemo(() => {
    const keyword = urlQuery.trim().toLowerCase()
    if (!keyword) return configs
    return configs.filter((c) => {
      const rule = ALL_PRACTICE_CONFIG_RULES[c.key]
      const matchesKey = c.key.toLowerCase().includes(keyword)
      const matchesLabel = (rule?.label ?? '').toLowerCase().includes(keyword)
      const desc = (c.description || rule?.description || '').toLowerCase()
      return matchesKey || matchesLabel || desc.includes(keyword)
    })
  }, [configs, urlQuery])

  const handleInitializeLiveDefaults = async () => {
    if (isInitializingLive || actionPendingRef.current || missingLiveKeys.length === 0) return
    actionPendingRef.current = true
    setIsInitializingLive(true)
    setListProblem(null)
    setStatusMessage('')
    let initProblem: NormalizedProblem | null = null
    try {
      await Promise.all(
        missingLiveKeys.map((key) => {
          const rule = LIVE_PRACTICE_CONFIG_RULES[key]
          return adminService.updateSystemConfig(key, {
            value: rule.defaultValue,
            description: rule.description,
          })
        }),
      )
      const msg = `Đã khởi tạo ${missingLiveKeys.length} tham số mặc định cho phỏng vấn trực tiếp.`
      setStatusMessage(msg)
    } catch (err: unknown) {
      initProblem = extractProblemDetails(
        err,
        'Không thể khởi tạo các tham số mặc định cho phỏng vấn trực tiếp.',
      )
    } finally {
      await loadConfigs()
      if (initProblem) {
        setListProblem(initProblem)
      }
      actionPendingRef.current = false
      setIsInitializingLive(false)
    }
  }

  const handleInitializeDefaults = async () => {
    if (isInitializing || actionPendingRef.current || missingCanonicalKeys.length === 0) return
    actionPendingRef.current = true
    setIsInitializing(true)
    setListProblem(null)
    setStatusMessage('')
    let initProblem: NormalizedProblem | null = null
    try {
      await Promise.all(
        missingCanonicalKeys.map((key) => {
          const rule = MF01_CONFIG_RULES[key]
          return adminService.updateSystemConfig(key, {
            value: rule.defaultValue,
            description: rule.description,
          })
        }),
      )
      const msg = `Đã khởi tạo ${missingCanonicalKeys.length} tham số mặc định cho luồng luyện tập.`
      setStatusMessage(msg)
    } catch (err: unknown) {
      initProblem = extractProblemDetails(err, 'Không thể khởi tạo các tham số mặc định cho luồng luyện tập.')
    } finally {
      await loadConfigs()
      if (initProblem) {
        setListProblem(initProblem)
      }
      actionPendingRef.current = false
      setIsInitializing(false)
    }
  }

  const handleOpenEdit = (config: SystemConfigItem) => {
    const rule = ALL_PRACTICE_CONFIG_RULES[config.key]
    setEditConfig(config)
    setConfigValue(
      rule?.valueType === 'boolean' ? config.value.trim().toLowerCase() : config.value,
    )
    setConfigDesc(config.description || '')
    setFieldErrors({})
    setDialogProblem(null)
  }

  const handleUpdateConfig = async (event: FormEvent) => {
    event.preventDefault()
    if (isUpdating || actionPendingRef.current || !editConfig) return

    let trimmedVal = configValue.trim()
    const rule = ALL_PRACTICE_CONFIG_RULES[editConfig.key]

    if (rule?.valueType === 'boolean') {
      const normalizedBool = trimmedVal.toLowerCase()
      if (normalizedBool !== 'true' && normalizedBool !== 'false') {
        setFieldErrors({ value: 'Giá trị cấu hình phải là true hoặc false.' })
        return
      }
      trimmedVal = normalizedBool
    } else if (rule) {
      const num = Number.parseInt(trimmedVal, 10)
      if (Number.isNaN(num) || !/^-?\d+$/.test(trimmedVal)) {
        const msg = 'Giá trị cấu hình phải là một số nguyên hợp lệ.'
        setFieldErrors({ value: msg })
        return
      }
      if (num < rule.min || num > rule.max) {
        const msg = `Giá trị phải nằm trong khoảng từ ${rule.min} đến ${rule.max}.`
        setFieldErrors({ value: msg })
        return
      }
      if (rule.validate) {
        const customErr = rule.validate(num, configs)
        if (customErr) {
          setFieldErrors({ value: customErr })
          return
        }
      }
    } else if (!trimmedVal) {
      const msg = 'Vui lòng nhập giá trị cho tham số này.'
      setFieldErrors({ value: msg })
      return
    }

    actionPendingRef.current = true
    setIsUpdating(true)
    setFieldErrors({})
    setDialogProblem(null)
    try {
      const targetKey = editConfig.key
      const nextDesc = configDesc.trim() || undefined
      const updated = await adminService.updateSystemConfig(targetKey, {
        value: trimmedVal,
        description: nextDesc,
      })
      setConfigs((prev) =>
        prev.map((item) =>
          item.key === targetKey
            ? {
                ...item,
                ...updated,
                value: updated?.value ?? trimmedVal,
                description: updated?.description ?? nextDesc ?? item.description,
              }
            : item,
        ),
      )
      const msg = `Đã cập nhật cấu hình [${targetKey}].`
      setStatusMessage(msg)
      setEditConfig(null)
    } catch (err: unknown) {
      const parsed = extractProblemDetails(err, 'Không thể cập nhật cấu hình.')
      setFieldErrors(
        mapProblemFieldErrors(err, CONFIG_FIELDS, {
          value: 'value',
          description: 'description',
        }),
      )
      setDialogProblem(parsed)
    } finally {
      actionPendingRef.current = false
      setIsUpdating(false)
    }
  }

  const activeRule = editConfig ? ALL_PRACTICE_CONFIG_RULES[editConfig.key] : undefined

  return (
    <div className={ds.page}>
      <AdminPageHeader
        icon={SlidersHorizontal}
        title="Cấu hình luyện tập"
        count={configs.length}
        description="Điều chỉnh số câu hỏi mỗi phiên, câu hỏi phụ, thời gian đệm và thời gian tự động đóng phiên luyện tập."
        actions={
          <>
            <button
              type="button"
              onClick={() => void loadConfigs()}
              disabled={loading}
              className={adminUi.btnSecondary}
            >
              <RefreshCw
                className={cn('size-4 motion-reduce:animate-none', loading && 'animate-spin')}
                strokeWidth={1.85}
                aria-hidden="true"
              />
              Làm mới
            </button>
            {!loading && !listProblem && missingCanonicalKeys.length > 0 ? (
              <button
                type="button"
                disabled={isInitializing}
                onClick={() => void handleInitializeDefaults()}
                className={adminUi.btnPrimary}
              >
                {isInitializing ? (
                  <LoaderCircle
                    className="size-4 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                ) : (
                  <Plus className="size-4" strokeWidth={1.85} aria-hidden="true" />
                )}
                Khởi tạo {missingCanonicalKeys.length} tham số mặc định còn thiếu
              </button>
            ) : null}
            {!loading && !listProblem && missingLiveKeys.length > 0 ? (
              <button
                type="button"
                disabled={isInitializingLive}
                onClick={() => void handleInitializeLiveDefaults()}
                className={adminUi.btnSecondary}
              >
                {isInitializingLive ? (
                  <LoaderCircle
                    className="size-4 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                ) : (
                  <Plus className="size-4" strokeWidth={1.85} aria-hidden="true" />
                )}
                Khởi tạo {missingLiveKeys.length} tham số phỏng vấn trực tiếp
              </button>
            ) : null}
          </>
        }
      />

      <AdminStateBanner
        problem={listProblem}
        statusMessage={statusMessage}
        onRetry={listProblem ? () => void loadConfigs() : undefined}
        onDismiss={() => {
          setListProblem(null)
          setStatusMessage('')
        }}
      />

      <section className={adminUi.card}>
        {/* Toolbar */}
        <div className={adminUi.toolbar}>
          <div className="relative min-w-0 flex-1 sm:max-w-md">
            <SearchField
              aria-label="Tìm tham số cấu hình theo khóa hoặc diễn giải"
              placeholder="Tìm khóa tham số, diễn giải…"
              value={searchInput.draft}
              onChange={(event) => searchInput.change(event.target.value)}
              onKeyDown={searchInput.onKeyDown}
              className={adminUi.input}
            />
          </div>
          {urlQuery ? (
            <button
              type="button"
              onClick={() => {
                searchInput.reset('')
                resetParams(['q'])
              }}
              className={adminUi.btnSubtle}
            >
              Xóa bộ lọc
            </button>
          ) : null}
        </div>

        {loading ? (
          <LoadingState label="Đang tải danh sách tham số..." className="min-h-56" />
        ) : filteredConfigs.length === 0 ? (
          listProblem ? null : (
            <div className="p-5">
              <EmptyState
                icon={SlidersHorizontal}
                title={
                  urlQuery
                    ? 'Không tìm thấy tham số phù hợp'
                    : 'Chưa có tham số cấu hình luyện tập nào.'
                }
                description={
                  urlQuery
                    ? 'Thử thay đổi từ khóa tìm kiếm.'
                    : 'Các tham số cấu hình sẽ xuất hiện tại đây hoặc có thể khởi tạo mặc định.'
                }
                action={
                  urlQuery ? (
                    <button
                      type="button"
                      onClick={() => {
                        searchInput.reset('')
                        resetParams(['q'])
                      }}
                      className={adminUi.btnSecondary}
                    >
                      Xóa bộ lọc
                    </button>
                  ) : null
                }
              />
            </div>
          )
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto md:block">
              <table className={cn(adminUi.table, 'min-w-[780px]')}>
                <thead className={adminUi.thead}>
                  <tr>
                    <th className="px-5 py-3.5">Tham số cấu hình</th>
                    <th className="px-4 py-3.5">Giá trị</th>
                    <th className="px-4 py-3.5">Diễn giải</th>
                    <th className="px-4 py-3.5">Cập nhật lúc</th>
                    <th className="px-5 py-3.5 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className={adminUi.tbody}>
                  {filteredConfigs.map((c) => {
                    const rule = ALL_PRACTICE_CONFIG_RULES[c.key]
                    const isBoolRule = rule?.valueType === 'boolean'
                    const isBoolTrue = c.value.trim().toLowerCase() === 'true'
                    return (
                      <tr key={c.id} className={adminUi.tr}>
                        <td className="px-5 py-3.5">
                          <span className="text-sm font-bold text-[#0F2854]">
                            {rule?.label ?? c.key}
                          </span>
                          <span className="mt-0.5 block font-mono text-[11px] font-medium text-[#475569]">
                            {c.key}
                          </span>
                          {rule ? (
                            <span className="mt-1 block text-xs font-medium text-[#1E3A5F] tabular-nums">
                              {isBoolRule ? 'Giá trị: true / false' : `Miền: ${rule.min} – ${rule.max}`}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-4 py-3.5">
                          {isBoolRule ? (
                            <span
                              className={cn(
                                'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-bold',
                                isBoolTrue
                                  ? 'border-[#b7e4cf] bg-[#e8f8f3] text-[#14765e]'
                                  : 'border-[#f0c5c9] bg-[#fff5f6] text-[#a43c47]',
                              )}
                            >
                              <span>{isBoolTrue ? 'Đang bật' : 'Đang tắt'}</span>
                              <span className="font-mono opacity-80">({c.value.trim().toLowerCase()})</span>
                            </span>
                          ) : (
                            <span className="inline-flex rounded-lg border border-[#94b8da] bg-[#edf5fd] px-3 py-1 font-mono text-sm font-bold text-[#1C4D8D] tabular-nums">
                              {c.value}
                            </span>
                          )}
                        </td>
                        <td className="max-w-md px-4 py-3.5 text-sm leading-relaxed text-[#1E3A5F]">
                          {c.description || rule?.description || '—'}
                        </td>
                        <td className="px-4 py-3.5 text-[13px] font-medium text-[#1E3A5F] tabular-nums">
                          {formatDateTimeVi(c.updatedAt)}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <button
                            type="button"
                            aria-label={`Chỉnh sửa ${c.key}`}
                            onClick={() => handleOpenEdit(c)}
                            className={adminUi.btnRowPrimary}
                          >
                            <Pencil className="size-3.5" strokeWidth={1.9} aria-hidden="true" />
                            Chỉnh sửa
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="space-y-3 p-4 md:hidden">
              {filteredConfigs.map((c) => {
                const rule = ALL_PRACTICE_CONFIG_RULES[c.key]
                const isBoolRule = rule?.valueType === 'boolean'
                const isBoolTrue = c.value.trim().toLowerCase() === 'true'
                return (
                  <article key={c.id} className={adminUi.mobileCard}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#0F2854]">
                          {rule?.label ?? c.key}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] font-medium break-all text-[#475569]">
                          {c.key}
                        </p>
                        {rule ? (
                          <p className="mt-0.5 text-xs font-medium text-[#1E3A5F] tabular-nums">
                            {isBoolRule ? 'Giá trị: true / false' : `Miền hợp lệ: ${rule.min} – ${rule.max}`}
                          </p>
                        ) : null}
                      </div>
                      {isBoolRule ? (
                        <span
                          className={cn(
                            'shrink-0 rounded-lg border px-2.5 py-1 text-xs font-bold',
                            isBoolTrue
                              ? 'border-[#b7e4cf] bg-[#e8f8f3] text-[#14765e]'
                              : 'border-[#f0c5c9] bg-[#fff5f6] text-[#a43c47]',
                          )}
                        >
                          {isBoolTrue ? 'Đang bật' : 'Đang tắt'}
                        </span>
                      ) : (
                        <span className="shrink-0 rounded-lg border border-[#94b8da] bg-[#edf5fd] px-2.5 py-1 font-mono text-sm font-bold text-[#1C4D8D] tabular-nums">
                          {c.value}
                        </span>
                      )}
                    </div>

                    <p className="mt-2.5 text-sm leading-relaxed text-[#1E3A5F]">
                      {c.description || rule?.description || '—'}
                    </p>
                    <p className="mt-2 text-xs font-medium text-[#1E3A5F] tabular-nums">
                      Cập nhật: {formatDateTimeVi(c.updatedAt)}
                    </p>

                    <div className="mt-3">
                      <button
                        type="button"
                        aria-label={`Chỉnh sửa ${c.key}`}
                        onClick={() => handleOpenEdit(c)}
                        className={cn(adminUi.btnMobilePrimary, 'w-full')}
                      >
                        <Pencil className="size-4" strokeWidth={1.9} aria-hidden="true" />
                        Chỉnh sửa
                      </button>
                    </div>
                  </article>
                )
              })}
            </div>
          </>
        )}
      </section>

      {/* Edit Config FormDialog */}
      <FormDialog
        open={Boolean(editConfig)}
        variant="calm"
        size="sm"
        busy={isUpdating}
        onClose={() => {
          if (!isUpdating) setEditConfig(null)
        }}
        icon={SlidersHorizontal}
        eyebrow={editConfig ? (activeRule?.label ?? editConfig.key) : undefined}
        title="Chỉnh sửa tham số hệ thống"
        footer={
          <SubmitDialogFooter
            variant="calm"
            form="admin-edit-config-form"
            onCancel={() => {
              if (!isUpdating) setEditConfig(null)
            }}
            label="Lưu cấu hình"
            busyLabel="Đang lưu…"
            busy={isUpdating}
          />
        }
      >
        {editConfig ? (
          <form
            id="admin-edit-config-form"
            onSubmit={handleUpdateConfig}
            noValidate
            className="space-y-3"
          >
            <AdminStateBanner problem={dialogProblem} />

            <div>
              <label htmlFor="config-value-input" className={adminUi.label}>
                Giá trị cấu hình
                {activeRule ? (
                  <span className="ml-1.5 text-xs font-medium text-[#1C4D8D] tabular-nums">
                    {activeRule.valueType === 'boolean'
                      ? '(true / false)'
                      : `(Miền hợp lệ: ${activeRule.min} – ${activeRule.max})`}
                  </span>
                ) : null}
              </label>
              {activeRule?.valueType === 'boolean' ? (
                <select
                  id="config-value-input"
                  value={configValue}
                  onChange={(event) => {
                    setConfigValue(event.target.value)
                    setFieldErrors((prev) => ({ ...prev, value: undefined }))
                  }}
                  aria-invalid={Boolean(fieldErrors.value)}
                  className={cn(
                    ds.field,
                    adminUi.input,
                    'mt-1.5 font-semibold',
                    fieldErrors.value && fieldInvalidClass,
                  )}
                >
                  <option value="true">Bật (true)</option>
                  <option value="false">Tắt (false)</option>
                </select>
              ) : (
                <input
                  id="config-value-input"
                  type={activeRule ? 'number' : 'text'}
                  min={activeRule?.min}
                  max={activeRule?.max}
                  step={activeRule ? '1' : undefined}
                  value={configValue}
                  onChange={(event) => {
                    setConfigValue(event.target.value)
                    setFieldErrors((prev) => ({ ...prev, value: undefined }))
                  }}
                  placeholder={activeRule ? `${activeRule.min} - ${activeRule.max}` : undefined}
                  aria-invalid={Boolean(fieldErrors.value)}
                  className={cn(
                    ds.field,
                    adminUi.input,
                    'mt-1.5 font-mono font-semibold tabular-nums',
                    fieldErrors.value && fieldInvalidClass,
                  )}
                />
              )}
              <FieldError message={fieldErrors.value} />
              {activeRule ? <p className={adminUi.helperText}>{activeRule.description}</p> : null}
            </div>

            <div>
              <label htmlFor="config-desc-input" className={adminUi.label}>
                Diễn giải nghiệp vụ
              </label>
              <textarea
                id="config-desc-input"
                value={configDesc}
                onChange={(event) => {
                  setConfigDesc(event.target.value)
                  setFieldErrors((prev) => ({ ...prev, description: undefined }))
                }}
                aria-invalid={Boolean(fieldErrors.description)}
                className={cn(adminUi.textarea, fieldErrors.description && fieldInvalidClass)}
              />
              <FieldError message={fieldErrors.description} />
            </div>
          </form>
        ) : null}
      </FormDialog>
    </div>
  )
}
