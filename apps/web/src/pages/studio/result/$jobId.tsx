import {
	SAMPLE_VARIANTS,
	SocialSharePanel,
	type VideoPlatform,
	VideoPreviewPlayer,
	selectVideoVariant,
} from '@/features/video-output'
import { Button } from '@1dragon/ui'
import { useParams } from '@tanstack/react-router'
import { type JSX, useState } from 'react'

export function StudioResultPage(): JSX.Element {
	const { jobId } = useParams({ from: '/studio/result/$jobId' })
	const [selectedPlatform, setSelectedPlatform] = useState<VideoPlatform>('tiktok')
	const [overlayPlatform, setOverlayPlatform] = useState<VideoPlatform>('tiktok')
	const [showSafeZone, setShowSafeZone] = useState(true)

	const selectedVariant = selectVideoVariant(SAMPLE_VARIANTS, selectedPlatform)

	if (!selectedVariant) {
		return <div className="mx-auto max-w-6xl px-4 py-8" />
	}

	return (
		<div className="mx-auto max-w-6xl space-y-4 px-4 py-8">
			<p className="text-sm text-muted-foreground">결과 Job ID: {jobId}</p>
			<VideoPreviewPlayer
				variants={SAMPLE_VARIANTS}
				selectedPlatform={selectedPlatform}
				overlayPlatform={overlayPlatform}
				showSafeZone={showSafeZone}
				onChangeSelectedPlatform={setSelectedPlatform}
				onChangeOverlayPlatform={setOverlayPlatform}
				onToggleSafeZone={() => setShowSafeZone((value) => !value)}
			/>
			<SocialSharePanel
				selectedVariantUrl={selectedVariant.videoUrl}
				selectedPlatform={selectedPlatform}
			/>
			<Button
				type="button"
				variant="outline"
				onClick={() => window.location.assign('/studio/create')}
			>
				다시 생성하기
			</Button>
		</div>
	)
}
