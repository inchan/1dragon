import { RouterProvider, createRoute, createRouter } from '@tanstack/react-router'
import type { JSX } from 'react'
import { Route as rootRoute } from './pages/__root'
import { DashboardPage } from './pages/dashboard'
import { LoginPage } from './pages/login/page'
import { OnboardingPage } from './pages/onboarding'
import { PricingPage } from './pages/pricing'
import { ProductAnalyzePage } from './pages/products/analyze'
import { SettingsIndexPage } from './pages/settings'
import { BillingSettingsPage } from './pages/settings/billing'
import { ProfileSettingsPage } from './pages/settings/profile'
import { StudioCreatePage } from './pages/studio/create'
import { StudioResultPage } from './pages/studio/result/$jobId'

function page<Path extends string>(path: Path, component: () => JSX.Element) {
	return createRoute({ getParentRoute: () => rootRoute, path, component })
}

const routeTree = rootRoute.addChildren([
	page('/dashboard', DashboardPage),
	page('/login', LoginPage),
	page('/onboarding', OnboardingPage),
	page('/pricing', PricingPage),
	page('/products/analyze', ProductAnalyzePage),
	page('/settings/billing', BillingSettingsPage),
	page('/settings', SettingsIndexPage),
	page('/settings/profile', ProfileSettingsPage),
	page('/studio/create', StudioCreatePage),
	page('/studio/result/$jobId', StudioResultPage),
])

export const router = createRouter({ routeTree })

declare module '@tanstack/react-router' {
	interface Register {
		router: typeof router
	}
}

export function App(): JSX.Element {
	return <RouterProvider router={router} />
}
