import { stat } from 'node:fs/promises'
import path from 'node:path'

export async function pickLatestArtifact(directoryPath, entries, prefix, suffix) {
	const matches = await Promise.all(
		entries
			.filter((entry) => entry.startsWith(prefix) && entry.endsWith(suffix))
			.map(async (entry) => ({
				name: entry,
				mtimeMs: (await stat(path.join(directoryPath, entry))).mtimeMs,
			})),
	)

	const latest = matches.sort(
		(left, right) => right.mtimeMs - left.mtimeMs || right.name.localeCompare(left.name),
	)[0]

	return latest ? path.join(directoryPath, latest.name) : null
}
