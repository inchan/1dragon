import type { VideoVariantItem } from './types'

export const SAMPLE_VARIANTS: ReadonlyArray<VideoVariantItem> = [
	{
		platform: 'tiktok',
		videoUrl: 'https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4',
		thumbnailUrl:
			'https://storage.googleapis.com/gtv-videos-bucket/sample/images/ForBiggerBlazes.jpg',
	},
	{
		platform: 'youtube_shorts',
		videoUrl: 'https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4',
		thumbnailUrl:
			'https://storage.googleapis.com/gtv-videos-bucket/sample/images/ForBiggerEscapes.jpg',
	},
	{
		platform: 'instagram_reels',
		videoUrl: 'https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4',
		thumbnailUrl: 'https://storage.googleapis.com/gtv-videos-bucket/sample/images/ForBiggerFun.jpg',
	},
]
