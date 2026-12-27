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

export function generateNodeName(node, currentCount, totalCount) {
    if (node.verilogLabel) return node.verilogLabel
    var parentVerilogLabel = node.parent.verilogLabel
    var nodeName
    if (node.label) {
        nodeName = sanitizeLabel(node.label)
    } else {
        nodeName = totalCount > 1 ? 'out_' + currentCount : 'out'
    }
    const parentEscaped = parentVerilogLabel.startsWith('\\')
    const nodeEscaped = nodeName.startsWith('\\')
    if (!parentEscaped && !nodeEscaped)
        return parentVerilogLabel + '_' + nodeName
    // An escaped identifier must start with \ and end with a space,
    // so join the bare names and escape the whole wire name once
    const parentName = parentEscaped
        ? parentVerilogLabel.slice(1, -1)
        : parentVerilogLabel
    const childName = nodeEscaped ? nodeName.slice(1, -1) : nodeName
    return '\\' + parentName + '_' + childName + ' '
}
