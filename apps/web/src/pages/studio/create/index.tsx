import { VideoCreatorWizard } from '@/widgets/video-creator'
import type { JSX } from 'react'

export function StudioCreatePage(): JSX.Element {
	return (
		<div className="mx-auto max-w-6xl px-4 py-8">
			<VideoCreatorWizard />
		</div>
	)
}
