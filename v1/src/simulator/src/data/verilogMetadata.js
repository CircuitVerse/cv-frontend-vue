// Keep the editor source and its file entry aligned when saving.
export function updateVerilogSource(metadata, code) {
    const topLevelFile =
        typeof metadata.topLevelFile === 'string' && metadata.topLevelFile
            ? metadata.topLevelFile
            : 'main.v'
    const files =
        metadata.files && typeof metadata.files === 'object' && !Array.isArray(metadata.files)
            ? metadata.files
            : {}
    metadata.code = code
    metadata.files = { ...files, [topLevelFile]: code }
    metadata.topLevelFile = topLevelFile
}
