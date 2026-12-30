export function sanitizeLabel(name) {
    var temp = name
    // if there is a space anywhere but the last place
    // replace spaces by "_"
    // last space is required for escaped id
    if (temp.search(/ /g) < temp.length - 1 && temp.search(/ /g) >= 0) {
        temp = temp.replace(/ Inverse/g, '_inv')
        temp = temp.replace(/ /g, '_')
    }
    // if first character is not \ already
    if (temp.substring(0, 1).search(/\\/g) < 0) {
        // if there are non-alphanum_ character, or first character is num, add \
        if (
            temp.search(/[\W]/g) > -1 ||
            temp.substring(0, 1).search(/[0-9]/g) > -1
        )
            temp = '\\' + temp + ' '
    }
    return temp
}

// Verilog treats `\name ` and `name` as the same identifier
export function plainName(name) {
    return name.startsWith('\\') ? name.slice(1, -1) : name
}

// Returns name, or name with a numeric suffix if it is already used,
// and marks the result as used
export function uniqueName(name, usedNames) {
    const escaped = name.startsWith('\\')
    let candidate = name
    for (let suffix = 1; usedNames.has(plainName(candidate)); suffix++) {
        candidate = escaped
            ? name.slice(0, -1) + '_' + suffix + ' '
            : name + '_' + suffix
    }
    usedNames.add(plainName(candidate))
    return candidate
}

export function generateNodeName(node, currentCount, totalCount) {
    if (node.verilogLabel) return node.verilogLabel
    var parentVerilogLabel = node.parent.verilogLabel
    var nodeName
    if (node.label) {
        nodeName = sanitizeLabel(node.label)
    } else {
        nodeName = totalCount > 1 ? 'out_' + currentCount : 'out'
    }
    if (parentVerilogLabel.substring(0, 1).search(/\\/g) < 0)
        return parentVerilogLabel + '_' + nodeName
    else
        return (
            parentVerilogLabel.substring(0, parentVerilogLabel.length - 1) +
            '_' +
            nodeName +
            ' '
        )
}
