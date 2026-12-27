import { ErrorCode } from '@1dragon/shared'

export const UNAUTHORIZED_RESPONSE = {
	success: false,
	error: { code: ErrorCode.UNAUTHORIZED, message: 'Authentication required' },
} as const

const GENERIC_ERROR_MESSAGE = 'An unexpected error occurred'

export function safeErrorMessage(error: unknown, nodeEnv: string): string {
	if (nodeEnv !== 'production') {
		return error instanceof Error ? error.message : String(error)
	}

	return GENERIC_ERROR_MESSAGE
}
