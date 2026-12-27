import { useMutation, useQuery } from '@tanstack/react-query'
import { authClient } from './client'

export function useAuth() {
	const { data: session, isLoading } = useQuery({
		queryKey: ['auth', 'session'],
		queryFn: async () => {
			const { data } = await authClient.getSession()
			return data
		},
	})

	const { mutate: signIn } = useMutation({
		mutationFn: (provider: 'kakao' | 'google' | 'apple') =>
			authClient.signIn.social({ provider, callbackURL: '/dashboard' }),
	})

	return {
		isLoading,
		isAuthenticated: session?.user != null,
		signIn,
	}
}
