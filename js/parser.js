/**
 * 純前端 AI 食譜規則解析器
 * 特別針對使用者的「6 區塊烘焙食譜產生器 Skill」（含 Markdown 表格、烘焙百分比、烘烤參數）
 * 以及一般 ChatGPT / Gemini 日常料理食譜進行結構化解析。
 */

const SECTION_RULES = [
  {
    key: 'intro',
    patterns: [
      /^食譜名稱與簡介$/,
      /^食譜名稱$/,
      /^品項名稱與簡介$/,
      /^簡介$/,
      /^食譜簡介$/,
      /^風味特色$/,
      /^成品特色$/
    ]
  },
  {
    key: 'equipment',
    patterns: [
      /^模具與設備規格$/,
      /^模具與設備$/,
      /^模具與工具$/,
      /^設備與模具$/,
      /^設備與工具$/,
      /^使用設備與工具$/,
      /^烤焙模具與設備$/,
      /^使用模具與設備$/,
      /^使用模具$/,
      /^模具規格$/,
      /^所需工具$/,
      /^工具清單$/,
      /^使用器具$/,
      /^器具選擇$/,
      /^模具$/,
      /^設備$/,
      /^器材$/,
      /^廚具$/
    ]
  },
  {
    key: 'ingredients',
    patterns: [
      /^材料清單與烘焙百分比$/,
      /^材料與烘焙百分比$/,
      /^食材與烘焙百分比$/,
      /^材料清單與比例$/,
      /^材料清單$/,
      /^食材清單$/,
      /^準備材料$/,
      /^準備食材$/,
      /^所需材料$/,
      /^所需食材$/,
      /^食材與份量$/,
      /^材料與份量$/,
      /^食材$/,
      /^材料$/,
      /^配方$/,
      /^備料$/
    ]
  },
  {
    key: 'bakingParams',
    patterns: [
      /^(?:烘烤|烤焙)參數(?:與時間)?$/,
      /^(?:烘烤|烤焙)溫度與時間$/,
      /^(?:烘烤|烤焙)(?:設定|條件)$/,
      /^(?:烘烤|烤焙)與發酵參數$/,
      /^烤溫與時間$/,
      /^烤溫設定$/,
      /^烤箱設定$/,
      /^烤溫$/,
      /^爐溫$/,
      /^baking\s+parameters$/i
    ]
  },
  {
    key: 'steps',
    patterns: [
      /^(?:詳細|詳盡|精簡|完整)?(?:製作|料理|烹調|烹飪|操作)?步驟(?:教學|詳解|說明)?$/,
      /^(?:詳細|詳盡)?(?:作法|做法)$/,
      /^製作流程$/,
      /^製作方法$/,
      /^step-by-step(?:\s+instructions)?$/i,
      /^instructions$/i
    ]
  },
  {
    key: 'tips',
    patterns: [
      /^備註與小撇步$/,
      /^小撇步與備註$/,
      /^小撇步與注意事項$/,
      /^注意事項與小撇步$/,
      /^注意事項與保存(?:技巧|方式|建議)?$/,
      /^備註與保存(?:技巧|方式|建議)?$/,
      /^小撇步$/,
      /^小貼士$/,
      /^備註$/,
      /^注意事項$/,
      /^保存(?:與復熱|與回溫|方式|技巧)(?:建議)?$/,
      /^保存方式與(?:復熱|回溫)建議$/,
      /^(?:復熱|回溫)建議$/,
      /^notes?\s*&\s*tips$/i,
      /^tips$/i,
      /^notes?$/i
    ]
  }
];

// 食材內常見次分類（在「材料」區塊內保留分組標題；若在頂層出現也歸入材料）
const INGREDIENT_SUBGROUP_RE =
  /^(主食材|主要食材|副食材|配料|調味料|調味|醬汁|醃料|淋醬|沾醬|麵糊|蛋糕體|麵糰|麵團|主麵糰|中種|湯種|液種|蛋黃糊|蛋白霜|蛋白糊|內餡|餡料|卡士達|奶酥|塔皮|派皮|餅乾底|表層|表面裝飾|裝飾|抹醬|糖漿|淋面|甘納許|A\.|B\.|C\.|Part\s*[A-C])/i;

// 針對使用者現有模具、設備與常備材料庫的自動標籤規則（含分類，供介面分組挑選）
export const TAG_GROUPS = {
  equipment: {
    label: '🧰 模具與器具',
    tags: [
      '磅蛋糕模', '吐司模', '6吋蛋糕模', '4吋戚風模', '瑪德蓮模', '費南雪模',
      '圓塔模', '布丁模', '慕斯圈', '紙模', 'STAUB烤盤',
      '烤箱', '電鍋', 'IH爐', 'STAUB鍋', '鑄鐵炒鍋', '不沾鍋', '微波復熱'
    ]
  },
  flavor: {
    label: '🍰 類別與風味',
    tags: [
      '烘焙', '磅蛋糕', '戚風', '吐司麵包', '司康', '餅乾', '鹹食',
      '巧克力可可', '抹茶', '伯爵茶', '檸檬', '草莓', '起司', '堅果果乾',
      '雞肉', '豬肉', '牛肉', '海鮮'
    ]
  }
};

export function getTagGroupKey(tag) {
  if (TAG_GROUPS.equipment.tags.includes(tag)) return 'equipment';
  if (TAG_GROUPS.flavor.tags.includes(tag)) return 'flavor';
  return 'custom';
}

const AUTO_TAG_RULES = [
  // 模具與烤盤
  { tag: '磅蛋糕模', re: /磅蛋糕模|16\s*[×xX*]\s*6/ },
  { tag: '吐司模', re: /吐司模|450\s*g.*吐司|12兩/ },
  { tag: '6吋蛋糕模', re: /6\s*吋.*(?:活動|陽極|蛋糕)?模/ },
  { tag: '4吋戚風模', re: /4\s*吋.*(?:戚風|活動|陽極)?模/ },
  { tag: '瑪德蓮模', re: /瑪德蓮/ },
  { tag: '費南雪模', re: /費南雪/ },
  { tag: '圓塔模', re: /圓塔模|70\s*[×xX*]\s*25|塔皮|蛋塔|鹹派|檸檬塔/ },
  { tag: '布丁模', re: /布丁模|焦糖布丁|布丁/ },
  { tag: '慕斯圈', re: /慕斯圈|壓模/ },
  { tag: '紙模', re: /拋棄式紙模|紙模|杯子蛋糕|馬芬/ },
  { tag: 'STAUB烤盤', re: /STAUB.*烤盤|陶瓷烤盤/i },

  // 電器與鍋具
  { tag: '烤箱', re: /烤箱|上火|下火|旋風|預熱/ },
  { tag: '電鍋', re: /電鍋|外鍋/ },
  { tag: 'IH爐', re: /IH\s*爐/i },
  { tag: 'STAUB鍋', re: /STAUB.*鑄鐵|琺瑯鑄鐵鍋/i },
  { tag: '鑄鐵炒鍋', re: /大古|鑄鐵炒鍋|鑄鐵鍋/ },
  { tag: '不沾鍋', re: /不沾鍋/ },
  { tag: '微波復熱', re: /微波爐|微波復熱|微波\s*\d+/ },

  // 品項類別
  { tag: '烘焙', re: /烘焙百分比|低筋麵粉|高筋麵粉|泡打粉|乾酵母|金燕子|上火.*下火|麵糊|打發/ },
  { tag: '磅蛋糕', re: /磅蛋糕/ },
  { tag: '戚風', re: /戚風/ },
  { tag: '吐司麵包', re: /吐司|麵包|高筋麵粉|北海道夢之力|山茶花|金黃冠|凱撒琳|發酵/ },
  { tag: '司康', re: /司康/ },
  { tag: '餅乾', re: /餅乾|曲奇|沙布列/ },
  { tag: '鹹食', re: /鹹派|鹹吐司|鹹司康|雞胸|雞腿|豬肉|牛排|蝦仁|鮪魚|高麗菜|小白菜|醬油|味醂|味噌|咖哩粉|孜然/ },

  // 風味與常備主力食材
  { tag: '巧克力可可', re: /可可粉|巧克力|法芙娜|瓜納拉|加勒比|嘉麗寶/ },
  { tag: '抹茶', re: /抹茶/ },
  { tag: '伯爵茶', re: /伯爵茶|早餐茶|紅茶/ },
  { tag: '檸檬', re: /檸檬/ },
  { tag: '草莓', re: /草莓/ },
  { tag: '起司', re: /起司|帕米桑|切達|乳酪/ },
  { tag: '堅果果乾', re: /核桃|杏仁片|杏仁薄片|杏仁粉|南瓜子|蔓越莓/ },
  { tag: '雞肉', re: /雞胸|雞腿|雞肉/ },
  { tag: '豬肉', re: /豬肉|豬五花|梅花豬/ },
  { tag: '牛肉', re: /牛排|牛肉/ },
  { tag: '海鮮', re: /蝦仁|鮮蝦|鮪魚|鮭魚|魚片/ }
];

function stripMarkdownInline(str) {
  return String(str || '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/(?<!\*)\*([^*]+?)\*(?!\*)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();
}

function cleanHeadingCandidate(line) {
  return stripMarkdownInline(line)
    .replace(/^#{1,6}\s*/, '')
    // 去掉開頭常見 emoji 與符號
    .replace(/^[\p{Extended_Pictographic}\uFE0F\u200D•▪▸►◆◇★☆●○※📌🔥🧁🍰🍞🥣📝💡✨]+\s*/gu, '')
    // 去掉編號如 "1." "1、" "一、" "(1)" "Step 1:"
    .replace(/^(?:\(\d+\)|（\d+）|\d+[.、)）]\s*|[一二三四五六七八九十]+[、.．]\s*)/, '')
    // 去掉外層【】或 []
    .replace(/^[【\[](.+?)[】\]]$/, '$1')
    .replace(/[：:]\s*$/, '')
    .trim();
}

function isMarkdownHeading(line) {
  return /^#{1,6}\s+/.test(line.trim());
}

function isStandaloneBoldOrBracketHeading(line) {
  const t = line.trim();
  if (/^\*\*[^*]{1,64}\*\*[:：.。]?$/.test(t)) return true;
  if (/^[【\[][^】\]]{1,56}[】\]][:：]?$/.test(t)) return true;
  if (/^(?:階段[一二三四五六七八九十\d]+|Part\s*[A-Z\d]+|[一二三四五六七八九十]+[、.．])\s*.{1,45}$/i.test(t)) return true;
  if (/^(?:\d+[.、]\s*)[一-龥A-Za-z0-9／/與和\s]{2,22}[:：]?$/.test(t) && t.length <= 28) return true;
  return false;
}

function detectSectionKey(line) {
  const trimmed = line.trim();
  if (!trimmed) return null;

  // 過長的句子不是區塊標題
  if (trimmed.length > 48 && !isMarkdownHeading(trimmed)) return null;

  // 條列子項若帶有冒號後內容（如「- 保存方式：冷凍可放 2 週」），保留為原區塊內容，不誤切區塊
  const isBullet = /^[-*•・]\s+/.test(trimmed);
  const stripped = stripMarkdownInline(trimmed.replace(/^[-*•・]\s+/, ''));
  const hasInlineContent = /^[^：:]{2,18}[：:]\s*\S+/.test(stripped);
  if (isBullet && hasInlineContent) return null;

  const labelOnly = hasInlineContent
    ? cleanHeadingCandidate(stripped.split(/[：:]/)[0])
    : cleanHeadingCandidate(stripped);
  if (!labelOnly) return null;

  // 移除括號內補充字（例如「材料清單與烘焙百分比（約 450g）」→「材料清單與烘焙百分比」）
  const baseLabel = labelOnly.replace(/[（(][^()（）]{1,20}[）)]\s*$/, '').trim();

  for (const rule of SECTION_RULES) {
    for (const pattern of rule.patterns) {
      if (pattern.test(labelOnly) || pattern.test(baseLabel)) {
        return rule.key;
      }
    }
  }
  return null;
}

function isTableRow(line) {
  const t = line.trim();
  return t.startsWith('|') && t.includes('|', 1);
}

function isTableSeparator(line) {
  const t = line.trim();
  return /^\|?[\s:|-]+\|[\s:|-]*$/.test(t) && t.includes('-');
}

function splitTableCells(line) {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|')) t = t.slice(0, -1);
  return t.split('|').map((c) => stripMarkdownInline(c));
}

function parseMarkdownTable(lines, currentGroup) {
  if (lines.length === 0) return [];
  const rows = [];
  let headerMap = null;
  let startIdx = 0;
  let activeGroup = currentGroup || '';

  if (lines.length >= 2 && isTableSeparator(lines[1])) {
    const headers = splitTableCells(lines[0]);
    headerMap = { group: -1, name: -1, amount: -1, percent: -1, note: -1 };
    headers.forEach((h, i) => {
      const lower = h.toLowerCase();
      if (/分組|組別|分類|類別|group|part/i.test(h)) {
        if (headerMap.group === -1) headerMap.group = i;
      } else if (/材料|食材|品項|項目|名稱|原料/.test(h)) {
        if (headerMap.name === -1) headerMap.name = i;
      } else if (/百分比|%|比例/.test(lower)) {
        if (headerMap.percent === -1) headerMap.percent = i;
      } else if (/重量|克|用量|份量|分量|數量|g\b|ml\b/i.test(lower)) {
        if (headerMap.amount === -1) headerMap.amount = i;
      } else if (/備註|說明|狀態|處理|品牌|note/i.test(lower)) {
        if (headerMap.note === -1) headerMap.note = i;
      }
    });
    if (headerMap.name === -1) headerMap.name = headerMap.group === 0 ? 1 : 0;
    if (headerMap.amount === -1 && headers.length >= headerMap.name + 2) {
      headerMap.amount = headerMap.name + 1;
    }
    startIdx = 2;
  }

  for (let i = startIdx; i < lines.length; i++) {
    if (isTableSeparator(lines[i])) continue;
    const cells = splitTableCells(lines[i]);
    if (cells.every((c) => !c)) continue;

    let name = '';
    let amount = '';
    let percent = '';
    let note = '';

    if (headerMap) {
      if (headerMap.group >= 0 && cells[headerMap.group]) {
        activeGroup = cells[headerMap.group];
      }
      name = cells[headerMap.name] || '';
      amount = headerMap.amount >= 0 ? (cells[headerMap.amount] || '') : '';
      percent = headerMap.percent >= 0 ? (cells[headerMap.percent] || '') : '';
      note = headerMap.note >= 0 ? (cells[headerMap.note] || '') : '';
      // 若還有未映射欄位且 note 為空，補進去
      if (!note && cells.length > 2) {
        const extras = cells
          .filter(
            (_, idx) =>
              idx !== headerMap.group &&
              idx !== headerMap.name &&
              idx !== headerMap.amount &&
              idx !== headerMap.percent &&
              idx !== headerMap.note
          )
          .filter(Boolean);
        if (extras.length) note = extras.join(' · ');
      }
    } else {
      name = cells[0] || '';
      amount = cells[1] || '';
      if (cells[2] && /%/.test(cells[2])) {
        percent = cells[2];
        note = cells.slice(3).filter(Boolean).join(' · ');
      } else {
        note = cells.slice(2).filter(Boolean).join(' · ');
      }
    }

    // 如果純數字在重量欄且表頭含 g，自動補上 g
    if (amount && /^\d+(?:\.\d+)?$/.test(amount)) {
      const headerLine = lines[0] || '';
      if (/克|\(g\)|（g）|\bg\b/i.test(headerLine)) {
        amount = `${amount}g`;
      }
    }
    if (percent === '-' || percent === '—' || percent === 'N/A') percent = '';
    if (note === '-' || note === '—') note = '';

    if (name) {
      rows.push({
        group: activeGroup,
        name,
        amount,
        percent,
        note
      });
    }
  }
  return rows;
}

function parseIngredientLine(rawLine, currentGroup) {
  let text = stripMarkdownInline(rawLine)
    .replace(/^[-*•・▪▸◦]\s*/, '')
    .replace(/^\[\s?[xX]?\s?\]\s*/, '')
    .replace(/^\d+[.、)）]\s*/, '')
    .trim();

  if (!text) return null;

  // 支援編輯模式用的管線分隔格式：名稱 | 份量 | 百分比 | 備註
  if (text.includes('|')) {
    const parts = text.split('|').map((s) => s.trim());
    return {
      group: currentGroup || '',
      name: parts[0] || text,
      amount: parts[1] || '',
      percent: parts[2] || '',
      note: parts[3] || ''
    };
  }

  let note = '';
  let percent = '';

  // 抽出尾端括號備註或烘焙百分比，例如（室溫軟化）或 (100%，過篩)
  const parenMatches = [...text.matchAll(/[（(]([^()（）]+)[）)]/g)];
  if (parenMatches.length > 0) {
    const lastMatch = parenMatches[parenMatches.length - 1];
    const inside = lastMatch[1].trim();
    const endsWithParen = lastMatch.index + lastMatch[0].length === text.length;
    if (endsWithParen) {
      text = text.slice(0, lastMatch.index).trim();
      const pctMatch = inside.match(/(\d+(?:\.\d+)?\s*%)/);
      if (pctMatch) {
        percent = pctMatch[1].replace(/\s+/g, '');
        const rest = inside.replace(pctMatch[0], '').replace(/^[,，、;\s·-]+|[,，、;\s·-]+$/g, '').trim();
        if (rest) note = rest;
      } else {
        note = inside;
      }
    }
  }

  // 也處理「 - 備註」或「 — 備註」
  const dashNoteMatch = text.match(/^(.+?)\s+[-—–]\s+(.+)$/);
  if (dashNoteMatch) {
    text = dashNoteMatch[1].trim();
    note = note ? `${dashNoteMatch[2].trim()}；${note}` : dashNoteMatch[2].trim();
  }

  // 抽出殘餘百分比
  const inlinePct = text.match(/\b(\d+(?:\.\d+)?\s*%)/);
  if (inlinePct && !percent) {
    percent = inlinePct[1].replace(/\s+/g, '');
    text = text.replace(inlinePct[0], '').replace(/[,，、\s]+$/, '').trim();
  }

  // 情況 1：用冒號分隔（例如「無鹽奶油：100g」）
  const colonMatch = text.match(/^([^：:]{1,28})[：:]\s*(.+)$/);
  if (colonMatch) {
    return {
      group: currentGroup || '',
      name: colonMatch[1].trim(),
      amount: colonMatch[2].trim(),
      percent,
      note
    };
  }

  // 情況 2：尾端帶數量與單位（例如「埃及豔后低筋麵粉 100g」、「雞蛋 2 顆」、「鹽 1/2 小匙」、「鮮奶 適量」）
  const qtyRegex =
    /^(.+?)\s+((?:約\s*)?(?:\d+(?:\.\d+)?(?:\s*[-~～]\s*\d+(?:\.\d+)?)?|\d+\/\d+|[半一二兩三四五六七八九十]+)\s*(?:g|kg|ml|cc|L|公克|克|毫升|大匙|小匙|茶匙|湯匙|匙|杯|顆|個|片|條|根|瓣|把|株|塊|盒|罐|包|滴|撮|份|支|朵|尾|隻|斤|兩)?|適量|少許|些許|依個人口味|隨意)$/i;
  const qtyMatch = text.match(qtyRegex);
  if (qtyMatch) {
    return {
      group: currentGroup || '',
      name: qtyMatch[1].trim(),
      amount: qtyMatch[2].trim(),
      percent,
      note
    };
  }

  return {
    group: currentGroup || '',
    name: text,
    amount: '',
    percent,
    note
  };
}

function parseIngredientsBlock(lines) {
  const result = [];
  let currentGroup = '';
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || /^---+$/.test(trimmed) || /^[\s|]+$/.test(trimmed)) {
      i++;
      continue;
    }

    // 略過表格上方的引用說明或烘焙百分比基準句（避免混進材料勾選列）
    if (/^>\s*/.test(trimmed) || /^以(?:總)?麵粉.*基準/.test(stripMarkdownInline(trimmed))) {
      i++;
      continue;
    }

    // Markdown 表格區塊
    if (isTableRow(trimmed)) {
      const tableLines = [];
      while (i < lines.length && isTableRow(lines[i])) {
        tableLines.push(lines[i]);
        i++;
      }
      result.push(...parseMarkdownTable(tableLines, currentGroup));
      continue;
    }

    // 判斷是否為次分類標題（如 ### 調味料、**塔皮：**、【主食材】）
    const candidate = cleanHeadingCandidate(trimmed);
    const isSubheading =
      (isMarkdownHeading(trimmed) || isStandaloneBoldOrBracketHeading(trimmed) || /[:：]$/.test(trimmed)) &&
      trimmed.length <= 28 &&
      !/\d+\s*(g|ml|顆|匙|克)/i.test(trimmed) &&
      (INGREDIENT_SUBGROUP_RE.test(candidate) || isMarkdownHeading(trimmed) || isStandaloneBoldOrBracketHeading(trimmed));

    if (isSubheading && candidate) {
      currentGroup = candidate;
      i++;
      continue;
    }

    const parsed = parseIngredientLine(trimmed, currentGroup);
    if (parsed) result.push(parsed);
    i++;
  }

  return result;
}

function isStepStageHeading(rawLine, nextNonEmptyLine = '') {
  const trimmed = rawLine.trim();
  if (!trimmed) return false;

  const stripped = stripMarkdownInline(trimmed);
  if (!stripped) return false;

  // 1. 明確的 Markdown 標題（### 階段名稱）或 [小標題] / 【小標題】
  if (isMarkdownHeading(trimmed) && stripped.length <= 65) return true;
  if (/^[【\[][^】\]]{1,56}[】\]][:：]?$/.test(trimmed)) return true;

  // 2. 整行粗體標題（不以句號結尾，避免誤抓一整段粗體步驟說明）
  if (/^\*\*[^*]{1,64}\*\*[:：.]?$/.test(trimmed) && !/。/.test(stripped)) return true;

  // 3. 階段編號標題（如「階段一：混合液體」、「一、混合液體」、「Part 1: ...」）
  if (
    /^(?:階段[一二三四五六七八九十\d]+|Part\s*[A-Z\d]+|[一二三四五六七八九十]+[、.．])\s*.+$/i.test(stripped) &&
    stripped.length <= 56 &&
    !/。/.test(stripped)
  ) {
    return true;
  }

  // 4. Gemini 常見巢狀編號階段標題：例如「1. **準備溫熱液體:** 約 3 分鐘｜液體微溫不燙手.」或「1. **番紅花浸泡**：」（底下接 * 條列）
  const numberedBoldStage = /^\d+[.、)）]\s*\*\*[^*]{2,36}[:：]?\*\*(?:\s*[:：]?\s*.{0,50})?$/.test(trimmed);
  if (numberedBoldStage && !/。/.test(stripped)) {
    const nextIsSubList = /^\s*(?:1[.、)）]|[-*•・])\s+/.test(nextNonEmptyLine || '');
    const endsWithColon = /[:：]\s*$/.test(stripped);
    const hasStageMeta = /[|｜]|[:：]\s*\S+/.test(stripped);
    if (nextIsSubList || endsWithColon || (hasStageMeta && stripped.length <= 56)) {
      return true;
    }
  }

  // 5. 非數字／非條列開頭的獨立標題行（例如「混合乾粉與水合靜置: 靜置 30 分鐘 | 自然起筋.」或「混合液體：」）
  const isNumberedOrBullet = /^(?:Step\s*\d+|\d+[.、)）]|\(\d+\)|（\d+）|[-*•・▪▸◦])\s*/i.test(trimmed);
  if (!isNumberedOrBullet && stripped.length <= 56 && !/。/.test(stripped)) {
    if (/[|｜]/.test(stripped) || /[:：]$/.test(stripped)) return true;
    // 沒有句號且不帶動詞長句的簡短標題行（例如「事前準備」「混合液體」）
    if (stripped.length <= 22 && !/[，,；;]/.test(stripped) && !/^(小提示|注意|提示|👉|⚠️)/.test(stripped)) {
      return true;
    }
  }

  return false;
}

function parseStepsBlock(lines) {
  const steps = [];
  let currentGroup = '';

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || /^---+$/.test(trimmed)) continue;

    // 找下一個非空行，協助判斷巢狀編號階段標題（例如 2. **階段名:** ... 底下又從 1. 開始）
    let nextNonEmpty = '';
    for (let j = i + 1; j < lines.length; j++) {
      const nt = lines[j].trim();
      if (nt && !/^---+$/.test(nt)) {
        nextNonEmpty = nt;
        break;
      }
    }

    // 步驟階段小標題
    if (isStepStageHeading(trimmed, nextNonEmpty)) {
      const heading = cleanHeadingCandidate(trimmed).replace(/[.。]\s*$/, '').trim();
      if (heading && heading.length <= 60) {
        currentGroup = heading;
        continue;
      }
    }

    // 編號步驟或條列步驟
    const numberedMatch = trimmed.match(/^(?:Step\s*\d+[：:.\s]*|\d+[.、)）]\s*|\(\d+\)\s*|（\d+）\s*|[-*•・]\s*)(.+)$/i);
    if (numberedMatch) {
      const text = stripMarkdownInline(numberedMatch[1]);
      if (text) {
        steps.push({ group: currentGroup, text });
      }
      continue;
    }

    // 若無編號且前面已有步驟，判斷是否為延續說明或獨立段落
    const cleaned = stripMarkdownInline(trimmed);
    if (cleaned) {
      if (steps.length > 0 && cleaned.length < 60 && /^(小提示|注意|提示|👉|⚠️)/.test(cleaned)) {
        steps[steps.length - 1].text += `\n${cleaned}`;
      } else {
        steps.push({ group: currentGroup, text: cleaned });
      }
    }
  }

  return steps;
}

function parseListBlock(lines) {
  const items = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed || /^---+$/.test(trimmed)) {
      i++;
      continue;
    }

    // 若烘烤參數或設備以 Markdown 表格呈現，也轉成好讀的條列文字
    if (isTableRow(trimmed)) {
      const tableLines = [];
      while (i < lines.length && isTableRow(lines[i])) {
        tableLines.push(lines[i]);
        i++;
      }
      const hasHeader = tableLines.length >= 2 && isTableSeparator(tableLines[1]);
      const start = hasHeader ? 2 : 0;
      for (let r = start; r < tableLines.length; r++) {
        if (isTableSeparator(tableLines[r])) continue;
        const cells = splitTableCells(tableLines[r]).filter(Boolean);
        if (cells.length >= 2) {
          items.push(`${cells[0]}：${cells.slice(1).join('｜')}`);
        } else if (cells.length === 1) {
          items.push(cells[0]);
        }
      }
      continue;
    }

    const cleaned = stripMarkdownInline(trimmed)
      .replace(/^#{1,6}\s*/, '')
      .replace(/^[-*•・▪▸◦]\s*/, '')
      .replace(/^\d+[.、)）]\s*/, '')
      .trim();

    // 略過僅為空分類標題的項目（如「使用設備與工具：」「烤焙溫度與時間：」）
    if (cleaned && !/^[^：:]{2,14}[：:]$/.test(cleaned)) items.push(cleaned);
    i++;
  }

  return items;
}

export function detectAutoTags(fullText) {
  const tags = [];
  for (const rule of AUTO_TAG_RULES) {
    if (rule.re.test(fullText)) {
      if (!tags.includes(rule.tag)) tags.push(rule.tag);
    }
  }
  return tags.slice(0, 7);
}

/**
 * 主解析函式：將任意 AI 回覆文字解析成結構化食譜物件
 */
export function parseRecipeText(rawText) {
  const normalized = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return {
      title: '',
      intro: '',
      calories: '',
      equipment: [],
      bakingParams: [],
      ingredients: [],
      steps: [],
      tips: [],
      tags: [],
      rawText: ''
    };
  }

  const lines = normalized.split('\n');
  const buckets = {
    preamble: [],
    intro: [],
    equipment: [],
    ingredients: [],
    bakingParams: [],
    steps: [],
    tips: []
  };

  let currentSection = 'preamble';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      buckets[currentSection].push('');
      continue;
    }

    // 若處於食材區塊，且遇到「調味料/麵糊/塔皮」之類次分類標題，保留在食材區塊內
    if (currentSection === 'ingredients') {
      const subCandidate = cleanHeadingCandidate(trimmed);
      if (
        (isMarkdownHeading(trimmed) || isStandaloneBoldOrBracketHeading(trimmed) || /[:：]$/.test(trimmed)) &&
        INGREDIENT_SUBGROUP_RE.test(subCandidate)
      ) {
        buckets.ingredients.push(line);
        continue;
      }
    }

    const detected = detectSectionKey(trimmed);
    if (detected) {
      // 避免把區塊標題內的單行內容吃掉（例如「烤溫：上火180/下火170」）
      const inlineContentMatch = stripMarkdownInline(trimmed)
        .replace(/^#{1,6}\s*/, '')
        .replace(/^[-*•・]\s*/, '')
        .match(/^[^：:]{2,16}[：:]\s*(.+)$/);

      currentSection = detected;
      if (inlineContentMatch && inlineContentMatch[1].trim()) {
        buckets[currentSection].push(inlineContentMatch[1].trim());
      }
      continue;
    }

    // 若在 preamble 遇到單獨的「調味料」或「主食材」，直接切換成 ingredients
    if (currentSection === 'preamble') {
      const subCandidate = cleanHeadingCandidate(trimmed);
      if ((isMarkdownHeading(trimmed) || isStandaloneBoldOrBracketHeading(trimmed)) && INGREDIENT_SUBGROUP_RE.test(subCandidate)) {
        currentSection = 'ingredients';
        buckets.ingredients.push(line);
        continue;
      }
    }

    buckets[currentSection].push(line);
  }

  // 解析菜名與簡介
  let title = '';
  const introLines = [];

  // 先從 preamble 找大標題（# 標題或第一行）
  for (const raw of buckets.preamble) {
    const t = raw.trim();
    if (!t || /^---+$/.test(t)) continue;
    // 略過 AI 開場寒暄句
    if (/^(好的|沒問題|當然|這是一份|為你設計|以下為你|以下提供|太棒了|沒問題！)/.test(stripMarkdownInline(t))) {
      continue;
    }
    if (!title) {
      title = cleanHeadingCandidate(t).replace(/^(品項名稱|食譜名稱|菜名)[：:]\s*/, '');
    } else {
      introLines.push(stripMarkdownInline(t));
    }
  }

  // 再檢查 intro 區塊（Gemini 6 區塊常把「品項名稱：xxx」放在第 1 區）
  for (const raw of buckets.intro) {
    const t = raw.trim();
    if (!t || /^---+$/.test(t)) continue;
    const cleaned = stripMarkdownInline(t).replace(/^[-*•・]\s*/, '');

    const explicitTitle = cleaned.match(/^(?:品項名稱|食譜名稱|菜名|名稱)[：:]\s*(.+)$/);
    if (explicitTitle) {
      title = cleanHeadingCandidate(explicitTitle[1]);
      continue;
    }

    if (!title && (isMarkdownHeading(t) || isStandaloneBoldOrBracketHeading(t) || cleaned.length <= 26)) {
      title = cleanHeadingCandidate(cleaned);
    } else {
      introLines.push(cleaned.replace(/^(?:簡介|風味特色|特色與口感|口感與風味)[：:]\s*/, ''));
    }
  }

  if (!title) {
    // 退而求其次取第一行非空字
    const firstNonEmpty = lines.find((l) => l.trim().length > 0) || '未命名食譜';
    title = cleanHeadingCandidate(firstNonEmpty).slice(0, 32) || '未命名食譜';
  }

  const equipment = parseListBlock(buckets.equipment);
  const bakingParams = parseListBlock(buckets.bakingParams);
  const ingredients = parseIngredientsBlock(buckets.ingredients);
  const steps = parseStepsBlock(buckets.steps);
  const rawTips = parseListBlock(buckets.tips);

  // 自動抓取熱量估算行（可出現在簡介、小撇步或任意段落中）
  const CALORIE_LINE_RE = /^(?:熱量估算|預估熱量|估計熱量|參考熱量|熱量)[：:]\s*(.+)$/;
  let calories = '';

  const filteredIntro = [];
  for (const line of introLines) {
    const m = line.match(CALORIE_LINE_RE);
    if (m && !calories) {
      calories = m[1].trim();
    } else {
      filteredIntro.push(line);
    }
  }

  const tips = [];
  for (const line of rawTips) {
    const m = line.match(CALORIE_LINE_RE);
    if (m && !calories) {
      calories = m[1].trim();
    } else {
      tips.push(line);
    }
  }

  // 若寫在獨立行但不在 intro/tips，也掃描全文補抓
  if (!calories) {
    for (const raw of lines) {
      const cleaned = stripMarkdownInline(raw).replace(/^[-*•・]\s*/, '').trim();
      const m = cleaned.match(CALORIE_LINE_RE);
      if (m) {
        calories = m[1].trim();
        break;
      }
    }
  }

  const intro = filteredIntro.filter(Boolean).join('\n').trim();
  const tags = detectAutoTags(normalized);

  return {
    title,
    intro,
    calories,
    equipment,
    bakingParams,
    ingredients,
    steps,
    tips,
    tags,
    rawText: normalized
  };
}

/**
 * 供「編輯/微調」表單使用的序列化與反序列化工具
 */
export function ingredientsToText(ingredients = []) {
  const lines = [];
  let lastGroup = '';
  for (const item of ingredients) {
    const group = (item.group || '').trim();
    if (group && group !== lastGroup) {
      if (lines.length > 0) lines.push('');
      lines.push(`[${group}]`);
      lastGroup = group;
    }
    const cols = [item.name || ''];
    if (item.amount || item.percent || item.note) cols.push(item.amount || '');
    if (item.percent || item.note) cols.push(item.percent || '');
    if (item.note) cols.push(item.note);
    lines.push(cols.join(' | '));
  }
  return lines.join('\n');
}

export function textToIngredients(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const result = [];
  let currentGroup = '';

  for (const raw of lines) {
    const t = raw.trim();
    if (!t) continue;
    const grpMatch = t.match(/^[\[【](.+?)[\]】]$/);
    if (grpMatch) {
      currentGroup = grpMatch[1].trim();
      continue;
    }
    const parsed = parseIngredientLine(t, currentGroup);
    if (parsed) result.push(parsed);
  }
  return result;
}

export function stepsToText(steps = []) {
  const lines = [];
  let lastGroup = '';
  let idx = 1;
  for (const step of steps) {
    const group = (step.group || '').trim();
    if (group && group !== lastGroup) {
      if (lines.length > 0) lines.push('');
      lines.push(`[${group}]`);
      lastGroup = group;
    }
    lines.push(`${idx}. ${step.text || ''}`);
    idx++;
  }
  return lines.join('\n');
}

export function textToSteps(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const result = [];
  let currentGroup = '';

  for (const raw of lines) {
    const t = raw.trim();
    if (!t) continue;
    const grpMatch = t.match(/^[\[【](.+?)[\]】]$/) || t.match(/^#{1,4}\s+(.+)$/);
    if (grpMatch) {
      currentGroup = grpMatch[1].trim();
      continue;
    }
    const cleaned = t.replace(/^\d+[.、)）]\s*/, '').replace(/^[-*•・]\s*/, '').trim();
    if (cleaned) {
      result.push({ group: currentGroup, text: cleaned });
    }
  }
  return result;
}
