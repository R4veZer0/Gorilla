export type VdfValue = string | VdfObject;
export interface VdfObject {
  [key: string]: VdfValue;
}

/**
 * Parses a Valve KeyValues (VDF / ACF) text document into a nested JS object.
 * Handles quoted strings, escaped characters, comments (`//`), and nested braces.
 */
export function parseVdf(input: string): VdfObject {
  const tokens: string[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];

    // Skip whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++;
      continue;
    }

    // Skip line comments
    if (ch === '/' && input[i + 1] === '/') {
      while (i < len && input[i] !== '\n') {
        i++;
      }
      continue;
    }

    // Braces
    if (ch === '{' || ch === '}') {
      tokens.push(ch);
      i++;
      continue;
    }

    // Quoted string
    if (ch === '"') {
      i++;
      let str = '';
      while (i < len && input[i] !== '"') {
        if (input[i] === '\\' && i + 1 < len) {
          const next = input[i + 1];
          if (next === 'n') str += '\n';
          else if (next === 't') str += '\t';
          else str += next;
          i += 2;
        } else {
          str += input[i];
          i++;
        }
      }
      i++; // consume closing quote
      tokens.push(str);
      continue;
    }

    // Unquoted token
    let token = '';
    while (
      i < len &&
      input[i] !== ' ' &&
      input[i] !== '\t' &&
      input[i] !== '\r' &&
      input[i] !== '\n' &&
      input[i] !== '{' &&
      input[i] !== '}'
    ) {
      token += input[i];
      i++;
    }
    if (token.length > 0) {
      tokens.push(token);
    }
  }

  let cursor = 0;

  function parseObject(): VdfObject {
    const obj: VdfObject = {};
    while (cursor < tokens.length) {
      const token = tokens[cursor];
      if (token === '}') {
        cursor++;
        return obj;
      }

      const key = token;
      cursor++;
      if (cursor >= tokens.length) break;

      const next = tokens[cursor];
      if (next === '{') {
        cursor++; // consume '{'
        obj[key] = parseObject();
      } else {
        obj[key] = next;
        cursor++;
      }
    }
    return obj;
  }

  return parseObject();
}

/**
 * Serializes a VdfObject back into Valve KeyValues format.
 */
export function serializeVdf(obj: VdfObject, indentLevel = 0): string {
  const indent = '\t'.repeat(indentLevel);
  const lines: string[] = [];

  for (const [key, value] of Object.entries(obj)) {
    const escapedKey = key.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    if (typeof value === 'string') {
      const escapedVal = value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      lines.push(`${indent}"${escapedKey}"\t\t"${escapedVal}"`);
    } else {
      lines.push(`${indent}"${escapedKey}"`);
      lines.push(`${indent}{`);
      lines.push(serializeVdf(value, indentLevel + 1));
      lines.push(`${indent}}`);
    }
  }

  return lines.join('\n');
}
