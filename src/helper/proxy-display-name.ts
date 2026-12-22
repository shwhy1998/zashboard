const segmenter =
  typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null

// Keep the original name for API calls, filtering and icon lookup.
export const proxyDisplayName = (name: string, icon?: string) => {
  if (!icon || !segmenter) return name

  const label = name.trimStart()
  const prefix = segmenter.segment(label).containing(0)?.segment
  if (!prefix || !/\p{Emoji_Presentation}|\uFE0F|\u20E3/u.test(prefix)) return name

  return label.slice(prefix.length).trimStart() || name
}

export interface RuleRouteParts {
  prefix: string
  target: string
  suffix: string
}

// Match sing-box rule suffix like "rule_set=geosite-youtube => route(📹 YouTube)"
export const parseRuleRouteTarget = (rule: string): RuleRouteParts | null => {
  const match = /^(.*=>\s*route\()(.+)(\)\s*)$/.exec(rule)
  if (!match) return null

  return {
    prefix: match[1],
    target: match[2],
    suffix: match[3],
  }
}

const countUnclosedParens = (text: string): number => {
  let depth = 0
  for (const ch of text) {
    if (ch === '(') depth += 1
    else if (ch === ')' && depth > 0) depth -= 1
  }
  return depth
}

// Fold compound sing-box rules with >2 &&/|| conditions to the first 2 + (+N), preserving raw prefix/suffix.
export const formatConnectionRuleDisplay = (rule: string): string => {
  const trimmed = rule.trim()
  if (!trimmed) return rule

  const actionMatch = /^(.*?)(\s*=>\s*.+)$/.exec(trimmed)
  const conditionPart = actionMatch ? actionMatch[1].trim() : trimmed
  const actionSuffix = actionMatch ? actionMatch[2] : ''

  const parts = conditionPart.split(/\s*(&&|\|\|)\s*/)
  const conditionCount = Math.ceil(parts.length / 2)
  if (conditionCount > 2) {
    const remaining = conditionCount - 2
    const preview = `${parts[0]} ${parts[1]} ${parts[2]}`
    const closingParens = ')'.repeat(countUnclosedParens(preview))
    return `${preview} (+${remaining})${closingParens}${actionSuffix}`
  }

  return trimmed
}
