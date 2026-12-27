import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'

type JobStreamPayload = {
	jobId: string
	newStatus: string
	progress: number
	errorMessage?: string | null
	retryCount?: number
	canRetry?: boolean
	timestamp: string
	metadata?: Record<string, unknown>
}

export type JobStreamMessage = {
	type: 'JOB_STATUS_CHANGED' | 'message'
	payload: JobStreamPayload
}

type MediaJob = {
	status?: string
	progress?: number
	errorMessage?: string | null
	retryCount?: number
	canRetry?: boolean
}

type UseJobStreamOptions = {
	jobId: string
	enabled?: boolean
	onUpdate?: (message: JobStreamMessage) => void
}

const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001'
const clampPercent = (value: number): number => Math.max(0, Math.min(100, Math.round(value)))
const toRecord = (value: unknown): Record<string, unknown> | null =>
	value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null

const parseJobStreamMessage = (rawData: string): JobStreamMessage | null => {
	try {
		const parsed = JSON.parse(rawData) as {
			type?: unknown
			payload?: unknown
			eventType?: unknown
		} | null
		if (!parsed || typeof parsed !== 'object') {
			return null
		}

		const payloadCandidate = toRecord(parsed.payload)
		if (!payloadCandidate) {
			return null
		}

		if (
			parsed.type !== 'JOB_STATUS_CHANGED' &&
			parsed.eventType !== 'JOB_STATUS_CHANGED' &&
			parsed.type !== 'message'
		) {
			return null
		}

		const rawStatus = payloadCandidate.newStatus
		// Check metadata.progress as fallback (for NotificationEvent format from SSE broker)
		const metadataInPayload = toRecord(payloadCandidate.metadata)
		const rawProgress =
			typeof payloadCandidate.progress === 'number'
				? payloadCandidate.progress
				: typeof metadataInPayload?.progress === 'number'
					? metadataInPayload.progress
					: payloadCandidate.progress
		if (typeof payloadCandidate.jobId !== 'string' || typeof rawStatus !== 'string') {
			return null
		}

		const progressValue = Number(rawProgress)
		const retries = Number(payloadCandidate.retryCount)

		return {
			type: 'JOB_STATUS_CHANGED',
			payload: {
				jobId: payloadCandidate.jobId,
				newStatus: rawStatus,
				progress: Number.isFinite(progressValue) ? clampPercent(progressValue) : 0,
				errorMessage:
					typeof payloadCandidate.errorMessage === 'string' ? payloadCandidate.errorMessage : null,
				retryCount: Number.isFinite(retries) ? Math.max(0, Math.round(retries)) : 0,
				canRetry: payloadCandidate.canRetry === true || payloadCandidate.canRetry === 'true',
				timestamp:
					typeof payloadCandidate.timestamp === 'string'
						? payloadCandidate.timestamp
						: new Date().toISOString(),
				metadata: toRecord(payloadCandidate.metadata) ?? {},
			},
		}
	} catch {
		return null
	}
}

function applyJobMessageToQueryCache(queryClient: QueryClient, message: JobStreamPayload): void {
	const { jobId, newStatus, progress, errorMessage, retryCount, canRetry } = message
	const update = {
		status: newStatus,
		progress,
		errorMessage: errorMessage ?? null,
		retryCount: retryCount ?? 0,
		canRetry: canRetry ?? false,
		updatedAt: new Date().toISOString(),
	}

	queryClient.setQueryData(['media-job', jobId], (previous: unknown) => {
		const record = toRecord(previous)
		if (!record) return { job: { jobId, ...update } }

		const job = toRecord(record.job)
		return job ? { ...record, job: { ...job, ...update } } : { ...record, ...update }
	})
}

export function useJobStream({ jobId, enabled = true, onUpdate }: UseJobStreamOptions): void {
	const queryClient = useQueryClient()
	const pollTimerRef = useRef<number | null>(null)

	useEffect(() => {
		if (!enabled || !jobId) {
			return
		}

		const handleMessage = (message: JobStreamMessage): void => {
			if (message.payload.jobId !== jobId) {
				return
			}

			applyJobMessageToQueryCache(queryClient, message.payload)
			onUpdate?.(message)
		}

		const applyPollSnapshot = (job: MediaJob): void => {
			if (!job || typeof job.status !== 'string') {
				return
			}

			const progress = Number.isFinite(Number(job.progress))
				? clampPercent(Number(job.progress))
				: 0

			handleMessage({
				type: 'JOB_STATUS_CHANGED',
				payload: {
					jobId,
					newStatus: job.status,
					progress,
					errorMessage: job.errorMessage ?? null,
					retryCount:
						typeof job.retryCount === 'number' ? Math.max(0, Math.round(job.retryCount)) : 0,
					canRetry: job.canRetry ?? false,
					timestamp: new Date().toISOString(),
				},
			})
		}

		const startPollingFallback = (): void => {
			if (pollTimerRef.current !== null) {
				return
			}

			pollTimerRef.current = window.setInterval(async () => {
				try {
					const response = await fetch(`${BASE_URL}/api/v1/media/jobs/${jobId}`, {
						credentials: 'include',
					})
					const json = (await response.json()) as {
						success?: boolean
						data?: { job?: MediaJob }
					}

					if (json.success && json.data?.job) {
						applyPollSnapshot(json.data.job)
					}
				} catch {
					// Keep polling as fallback
				}
			}, 5000)
		}

		const eventSource = new EventSource(`${BASE_URL}/api/v1/media/jobs/${jobId}/stream`, {
			withCredentials: true,
		})

		const receiveMessage = (event: MessageEvent<string>): void => {
			const message = parseJobStreamMessage(event.data)
			if (message) handleMessage(message)
		}

		eventSource.onmessage = receiveMessage
		eventSource.addEventListener('JOB_STATUS_CHANGED', receiveMessage)

		eventSource.onerror = () => {
			eventSource.close()
			startPollingFallback()
		}

		return () => {
			eventSource.close()
			if (pollTimerRef.current !== null) {
				window.clearInterval(pollTimerRef.current)
				pollTimerRef.current = null
			}
		}
	}, [enabled, jobId, onUpdate, queryClient])
}
