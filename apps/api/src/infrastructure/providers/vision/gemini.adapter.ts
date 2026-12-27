import type {
	VisionAnalysisOutput,
	VisionAnalyzerInput,
	VisionAnalyzerPort,
} from '@/domain/product/ports.js'
import { Mood, ProductCategory, StylePreset } from '@1dragon/shared'

export class GeminiVisionAdapter implements VisionAnalyzerPort {
	public async analyze(input: VisionAnalyzerInput): Promise<VisionAnalysisOutput> {
		return {
			category: input.categoryHint ?? ProductCategory.OTHER,
			keywords: ['fallback', 'vision'],
			moods: [Mood.CALM],
			colors: ['#ffffff'],
			targetAudience: 'general',
			suggestedStyles: [StylePreset.DYNAMIC],
			isProductImage: true,
			confidence: 0.68,
		}
	}
}
