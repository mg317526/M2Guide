export function normalizeSearchText(input: string) {
  return input.trim().toLowerCase();
}

function wildcardToRegex(input: string) {
  const escaped = input.replace(/[|\\{}()[\]^$+?.]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(escaped, "i");
}

export function matchesKeyword(haystack: string, keyword: string) {
  if (!keyword) {
    return true;
  }

  const normalizedHaystack = haystack.toLowerCase();
  const normalizedKeyword = normalizeSearchText(keyword);
  if (!normalizedKeyword) {
    return true;
  }

  if (normalizedKeyword.includes("*") || normalizedKeyword.includes("?")) {
    return wildcardToRegex(normalizedKeyword).test(haystack);
  }

  return normalizedHaystack.includes(normalizedKeyword);
}

export function scoreMatch(fields: string[], keyword: string) {
  const normalizedKeyword = normalizeSearchText(keyword);
  if (!normalizedKeyword) {
    return 0;
  }

  let score = -1;
  for (const field of fields) {
    const value = field.toLowerCase();
    if (!matchesKeyword(field, normalizedKeyword)) {
      continue;
    }

    if (value === normalizedKeyword) {
      score = Math.max(score, 120);
    } else if (value.startsWith(normalizedKeyword)) {
      score = Math.max(score, 90);
    } else if (value.includes(normalizedKeyword)) {
      score = Math.max(score, 70);
    } else {
      score = Math.max(score, 50);
    }
  }

  return score;
}
