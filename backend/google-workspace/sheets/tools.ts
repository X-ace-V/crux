// google-workspace/sheets/tools.ts
// Tool definitions and handlers for Google Sheets in the Google Workspace MCP server

import type { sheets_v4, drive_v3 } from 'googleapis';
import {
  parseA1Range,
  parseHexColor,
  colorToHex,
  formatConditionalRulesSection,
  fetchSheetsWithRules,
  selectSheet,
  parseConditionValues,
  parseGradientPoints,
  buildBooleanRule,
  buildGradientRule,
  maybeGetErrorSection,
  maybeGetHyperlinkSection,
  a1RangeForValues,
  CONDITION_TYPES,
} from './helpers.js';

// ============================================================
// Tool Definitions (JSON Schema for MCP)
// ============================================================

export const SHEETS_TOOL_DEFINITIONS = [
  {
    name: 'list_spreadsheets',
    description: 'List spreadsheets from Google Drive that the user has access to, ordered by most recently modified.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        maxResults: { type: 'number', description: 'Maximum number of spreadsheets to return (default 25)', default: 25 },
      },
    },
  },
  {
    name: 'get_spreadsheet_info',
    description: 'Get information about a specific spreadsheet including its sheets, their sizes, and conditional formatting rule summaries.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        spreadsheetId: { type: 'string', description: 'The ID of the spreadsheet' },
      },
      required: ['spreadsheetId'],
    },
  },
  {
    name: 'read_sheet_values',
    description: 'Read values from a specific range in a Google Sheet. Optionally include hyperlink metadata. Automatically detects and reports cell errors.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        spreadsheetId: { type: 'string', description: 'The ID of the spreadsheet' },
        range: { type: 'string', description: 'The A1 range to read (e.g. "Sheet1!A1:D10", "A1:Z1000"). Defaults to "A1:Z1000".' },
        includeHyperlinks: { type: 'boolean', description: 'If true, also fetch hyperlink metadata for the range (slower for large ranges). Default: false.' },
      },
      required: ['spreadsheetId'],
    },
  },
  {
    name: 'modify_sheet_values',
    description: 'Write, update, or clear values in a Google Sheet range. Provide values as a 2D JSON array, or set clearValues to true to clear. Reports any cell errors after writing.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        spreadsheetId: { type: 'string', description: 'The ID of the spreadsheet' },
        range: { type: 'string', description: 'The A1 range to modify (e.g. "Sheet1!A1:D10")' },
        values: {
          type: 'array',
          items: { type: 'array', items: { type: 'string' } },
          description: '2D array of values to write (e.g. [["Name","Age"],["Alice","30"]])',
        },
        valueInputOption: {
          type: 'string',
          enum: ['RAW', 'USER_ENTERED'],
          description: 'How to interpret input: RAW (literal) or USER_ENTERED (parsed like typing in UI). Default: USER_ENTERED.',
        },
        clearValues: { type: 'boolean', description: 'If true, clears the range instead of writing values', default: false },
      },
      required: ['spreadsheetId', 'range'],
    },
  },
  {
    name: 'create_spreadsheet',
    description: 'Create a new Google Spreadsheet with optional sheet names.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        title: { type: 'string', description: 'Title for the new spreadsheet' },
        sheetNames: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional list of sheet tab names to create (default: one sheet named "Sheet1")',
        },
      },
      required: ['title'],
    },
  },
  {
    name: 'create_sheet',
    description: 'Add a new sheet (tab) to an existing spreadsheet.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        spreadsheetId: { type: 'string', description: 'The ID of the spreadsheet' },
        sheetName: { type: 'string', description: 'Name for the new sheet tab' },
      },
      required: ['spreadsheetId', 'sheetName'],
    },
  },
  {
    name: 'format_sheet_range',
    description: 'Apply formatting to a range: background color, text color, bold, italic, font size, number format, wrap strategy, alignment.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        spreadsheetId: { type: 'string', description: 'The ID of the spreadsheet' },
        range: { type: 'string', description: 'A1 range to format (e.g. "Sheet1!A1:D1")' },
        backgroundColor: { type: 'string', description: 'Background color in hex (e.g. "#FF0000")' },
        textColor: { type: 'string', description: 'Text color in hex (e.g. "#000000")' },
        bold: { type: 'boolean', description: 'Whether to bold the text' },
        italic: { type: 'boolean', description: 'Whether to italicize the text' },
        fontSize: { type: 'number', description: 'Font size in points' },
        numberFormatType: {
          type: 'string',
          enum: ['NUMBER', 'CURRENCY', 'PERCENT', 'SCIENTIFIC', 'DATE', 'TIME', 'DATE_TIME', 'TEXT'],
          description: 'Number format type',
        },
        numberFormatPattern: { type: 'string', description: 'Number format pattern (e.g. "#,##0.00")' },
        wrapStrategy: {
          type: 'string',
          enum: ['WRAP', 'CLIP', 'OVERFLOW_CELL'],
          description: 'Text wrapping strategy',
        },
        horizontalAlignment: {
          type: 'string',
          enum: ['LEFT', 'CENTER', 'RIGHT'],
          description: 'Horizontal text alignment',
        },
        verticalAlignment: {
          type: 'string',
          enum: ['TOP', 'MIDDLE', 'BOTTOM'],
          description: 'Vertical text alignment',
        },
      },
      required: ['spreadsheetId', 'range'],
    },
  },
  {
    name: 'add_conditional_formatting',
    description:
      'Add a conditional formatting rule to a range. Supports boolean rules (e.g. NUMBER_GREATER, TEXT_CONTAINS, CUSTOM_FORMULA) ' +
      'and gradient rules. Provide gradient_points for gradient rules, or condition_type + colors for boolean rules.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        spreadsheetId: { type: 'string', description: 'The ID of the spreadsheet' },
        range: { type: 'string', description: 'A1 range to apply the rule (e.g. "Sheet1!A1:D10")' },
        conditionType: {
          type: 'string',
          description:
            'Boolean condition type. One of: NUMBER_GREATER, NUMBER_GREATER_THAN_EQ, NUMBER_LESS, NUMBER_LESS_THAN_EQ, ' +
            'NUMBER_EQ, NUMBER_NOT_EQ, TEXT_CONTAINS, TEXT_NOT_CONTAINS, TEXT_STARTS_WITH, TEXT_ENDS_WITH, TEXT_EQ, ' +
            'DATE_BEFORE, DATE_AFTER, DATE_EQ, NOT_BLANK, BLANK, CUSTOM_FORMULA, ONE_OF_RANGE, etc.',
        },
        conditionValues: {
          type: 'array',
          items: { type: 'string' },
          description: 'Values for the condition (e.g. ["100"] for NUMBER_GREATER, ["=$B2>1000"] for CUSTOM_FORMULA)',
        },
        backgroundColor: { type: 'string', description: 'Background color for matching cells (hex, e.g. "#FF0000")' },
        textColor: { type: 'string', description: 'Text color for matching cells (hex, e.g. "#FFFFFF")' },
        ruleIndex: {
          type: 'number',
          description: 'Position to insert the rule (0-based). Defaults to end of rule list.',
        },
        gradientPoints: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              type: { type: 'string', description: 'Point type: MIN, MAX, NUMBER, PERCENT, or PERCENTILE' },
              color: { type: 'string', description: 'Color in hex (e.g. "#FFFFFF")' },
              value: { type: 'string', description: 'Value (required for NUMBER, PERCENT, PERCENTILE)' },
            },
            required: ['type', 'color'],
          },
          description: 'For gradient rules: 2 or 3 points (min/max or min/mid/max). Overrides conditionType/colors.',
        },
      },
      required: ['spreadsheetId', 'range'],
    },
  },
  {
    name: 'update_conditional_formatting',
    description:
      'Update an existing conditional formatting rule by its index on a sheet. ' +
      'Only provided fields are changed; others are preserved from the existing rule.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        spreadsheetId: { type: 'string', description: 'The ID of the spreadsheet' },
        ruleIndex: { type: 'number', description: 'Zero-based index of the rule to update on the target sheet' },
        range: { type: 'string', description: 'New A1 range for the rule (optional, keeps existing if omitted)' },
        conditionType: { type: 'string', description: 'New boolean condition type (optional)' },
        conditionValues: {
          type: 'array',
          items: { type: 'string' },
          description: 'New condition values (optional)',
        },
        backgroundColor: { type: 'string', description: 'New background color (hex)' },
        textColor: { type: 'string', description: 'New text color (hex)' },
        sheetName: { type: 'string', description: 'Sheet name to target (defaults to first sheet if range not provided)' },
        gradientPoints: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              type: { type: 'string' },
              color: { type: 'string' },
              value: { type: 'string' },
            },
            required: ['type', 'color'],
          },
          description: 'For gradient rules: 2 or 3 points to replace the gradient definition.',
        },
      },
      required: ['spreadsheetId', 'ruleIndex'],
    },
  },
  {
    name: 'delete_conditional_formatting',
    description: 'Delete an existing conditional formatting rule by its index on a sheet.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        spreadsheetId: { type: 'string', description: 'The ID of the spreadsheet' },
        ruleIndex: { type: 'number', description: 'Zero-based index of the rule to delete' },
        sheetName: { type: 'string', description: 'Sheet name to target (defaults to first sheet)' },
      },
      required: ['spreadsheetId', 'ruleIndex'],
    },
  },
];

// ============================================================
// Tool Handler Dispatcher
// ============================================================

export async function handleSheetsToolCall(
  name: string,
  args: Record<string, unknown>,
  sheetsApi: sheets_v4.Sheets,
  drive: drive_v3.Drive,
): Promise<string> {
  switch (name) {
    // ── List spreadsheets (via Drive) ──
    case 'list_spreadsheets': {
      const maxResults = (args.maxResults as number) || 25;
      const res = await drive.files.list({
        q: "mimeType='application/vnd.google-apps.spreadsheet'",
        pageSize: maxResults,
        fields: 'files(id,name,modifiedTime,webViewLink)',
        orderBy: 'modifiedTime desc',
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      });

      const files = res.data.files || [];
      if (!files.length) return JSON.stringify({ spreadsheets: [], message: 'No spreadsheets found.' });

      const spreadsheets = files.map(f => ({
        id: f.id,
        name: f.name,
        modifiedTime: f.modifiedTime,
        webViewLink: f.webViewLink,
      }));

      return JSON.stringify({ spreadsheets, count: files.length });
    }

    // ── Get spreadsheet info (with conditional format summaries) ──
    case 'get_spreadsheet_info': {
      const spreadsheetId = args.spreadsheetId as string;

      const { sheets: sheetsData, sheetTitles } = await fetchSheetsWithRules(sheetsApi, spreadsheetId);

      // Also get grid properties in a single call
      const metaRes = await sheetsApi.spreadsheets.get({
        spreadsheetId,
        fields: 'spreadsheetId,properties(title,locale),sheets(properties(title,sheetId,gridProperties(rowCount,columnCount)))',
      });

      const gridInfo = new Map<number, { rowCount: number; columnCount: number }>();
      for (const s of metaRes.data.sheets || []) {
        const sid = s.properties?.sheetId;
        if (sid != null) {
          gridInfo.set(sid, {
            rowCount: s.properties?.gridProperties?.rowCount ?? 0,
            columnCount: s.properties?.gridProperties?.columnCount ?? 0,
          });
        }
      }

      const sheetsInfo = sheetsData.map(s => {
        const props = (s.properties as Record<string, unknown>) || {};
        const sheetId = props.sheetId as number;
        const title = (props.title as string) || 'Unknown';
        const grid = gridInfo.get(sheetId);
        const rules = (s.conditionalFormats as Record<string, unknown>[]) || [];

        return {
          title,
          sheetId,
          rowCount: grid?.rowCount ?? 0,
          columnCount: grid?.columnCount ?? 0,
          conditionalFormatCount: rules.length,
          conditionalFormatSummary: rules.length
            ? formatConditionalRulesSection(title, rules, sheetTitles, '  ')
            : undefined,
        };
      });

      return JSON.stringify({
        spreadsheetId: metaRes.data.spreadsheetId,
        title: metaRes.data.properties?.title,
        locale: metaRes.data.properties?.locale,
        sheets: sheetsInfo,
      });
    }

    // ── Read sheet values (with error detection & optional hyperlinks) ──
    case 'read_sheet_values': {
      const spreadsheetId = args.spreadsheetId as string;
      const range = (args.range as string) || 'A1:Z1000';
      const includeHyperlinks = args.includeHyperlinks as boolean;

      const res = await sheetsApi.spreadsheets.values.get({ spreadsheetId, range });
      const values = res.data.values || [];
      const resolvedRange = res.data.range || range;

      // Base response
      const result: Record<string, unknown> = {
        range: resolvedRange,
        values,
        rowCount: values.length,
        columnCount: values.length > 0 ? Math.max(...values.map(r => r.length)) : 0,
      };

      // Enrich with error details if any cells have error tokens
      const errorSection = await maybeGetErrorSection(sheetsApi, spreadsheetId, resolvedRange, values);
      if (errorSection) result.errorDetails = errorSection;

      // Optionally fetch hyperlinks
      if (includeHyperlinks && values.length) {
        const hyperlinkSection = await maybeGetHyperlinkSection(sheetsApi, spreadsheetId, resolvedRange, values);
        if (hyperlinkSection) result.hyperlinkDetails = hyperlinkSection;
      }

      return JSON.stringify(result);
    }

    // ── Modify sheet values (with post-write error detection) ──
    case 'modify_sheet_values': {
      const spreadsheetId = args.spreadsheetId as string;
      const range = args.range as string;
      const clearValues = args.clearValues as boolean;

      if (clearValues) {
        const res = await sheetsApi.spreadsheets.values.clear({ spreadsheetId, range });
        return JSON.stringify({ cleared: true, clearedRange: res.data.clearedRange });
      }

      const values = args.values as string[][];
      if (!values || !values.length) {
        throw new Error("Either 'values' must be provided or 'clearValues' must be true.");
      }

      const valueInputOption = (args.valueInputOption as string) || 'USER_ENTERED';
      const res = await sheetsApi.spreadsheets.values.update({
        spreadsheetId,
        range,
        valueInputOption,
        includeValuesInResponse: true,
        responseValueRenderOption: 'FORMATTED_VALUE',
        requestBody: { values },
      });

      const result: Record<string, unknown> = {
        updated: true,
        updatedRange: res.data.updatedRange,
        updatedRows: res.data.updatedRows,
        updatedColumns: res.data.updatedColumns,
        updatedCells: res.data.updatedCells,
      };

      // Check written values for errors (formulas that resolve to #ERROR! etc.)
      const updatedValues = (res.data as Record<string, unknown>).updatedData as Record<string, unknown> | undefined;
      const returnedValues = (updatedValues?.values as unknown[][]) || [];
      if (returnedValues.length) {
        const updatedRange = (res.data.updatedRange as string) || range;
        const errorSection = await maybeGetErrorSection(sheetsApi, spreadsheetId, updatedRange, returnedValues);
        if (errorSection) result.errorDetails = errorSection;
      }

      return JSON.stringify(result);
    }

    // ── Create spreadsheet ──
    case 'create_spreadsheet': {
      const title = args.title as string;
      const sheetNames = args.sheetNames as string[] | undefined;

      const requestBody: sheets_v4.Schema$Spreadsheet = { properties: { title } };
      if (sheetNames?.length) {
        requestBody.sheets = sheetNames.map(n => ({ properties: { title: n } }));
      }

      const res = await sheetsApi.spreadsheets.create({
        requestBody,
        fields: 'spreadsheetId,spreadsheetUrl,properties(title,locale)',
      });

      return JSON.stringify({
        spreadsheetId: res.data.spreadsheetId,
        spreadsheetUrl: res.data.spreadsheetUrl,
        title: res.data.properties?.title,
      });
    }

    // ── Create sheet tab ──
    case 'create_sheet': {
      const spreadsheetId = args.spreadsheetId as string;
      const sheetName = args.sheetName as string;

      const res = await sheetsApi.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: { requests: [{ addSheet: { properties: { title: sheetName } } }] },
      });

      const reply = res.data.replies?.[0]?.addSheet;
      return JSON.stringify({
        created: true,
        sheetName,
        sheetId: reply?.properties?.sheetId,
        spreadsheetId,
      });
    }

    // ── Format sheet range ──
    case 'format_sheet_range': {
      const spreadsheetId = args.spreadsheetId as string;
      const rangeName = args.range as string;

      const meta = await sheetsApi.spreadsheets.get({
        spreadsheetId,
        fields: 'sheets(properties(sheetId,title))',
      });
      const sheetsList = meta.data.sheets || [];
      const gridRange = parseA1Range(rangeName, sheetsList);

      // Build cell format
      const userEnteredFormat: Record<string, unknown> = {};
      const fields: string[] = [];

      const bgColor = args.backgroundColor ? parseHexColor(args.backgroundColor as string) : null;
      if (bgColor) {
        userEnteredFormat.backgroundColor = bgColor;
        fields.push('userEnteredFormat.backgroundColor');
      }

      const textFormat: Record<string, unknown> = {};
      const txtColor = args.textColor ? parseHexColor(args.textColor as string) : null;
      if (txtColor) {
        textFormat.foregroundColor = txtColor;
        fields.push('userEnteredFormat.textFormat.foregroundColor');
      }
      if (args.bold !== undefined) {
        textFormat.bold = args.bold as boolean;
        fields.push('userEnteredFormat.textFormat.bold');
      }
      if (args.italic !== undefined) {
        textFormat.italic = args.italic as boolean;
        fields.push('userEnteredFormat.textFormat.italic');
      }
      if (args.fontSize !== undefined) {
        textFormat.fontSize = args.fontSize as number;
        fields.push('userEnteredFormat.textFormat.fontSize');
      }
      if (Object.keys(textFormat).length) userEnteredFormat.textFormat = textFormat;

      if (args.numberFormatType) {
        const nf: Record<string, string> = { type: (args.numberFormatType as string).toUpperCase() };
        if (args.numberFormatPattern) nf.pattern = args.numberFormatPattern as string;
        userEnteredFormat.numberFormat = nf;
        fields.push('userEnteredFormat.numberFormat');
      }
      if (args.wrapStrategy) {
        userEnteredFormat.wrapStrategy = (args.wrapStrategy as string).toUpperCase();
        fields.push('userEnteredFormat.wrapStrategy');
      }
      if (args.horizontalAlignment) {
        userEnteredFormat.horizontalAlignment = (args.horizontalAlignment as string).toUpperCase();
        fields.push('userEnteredFormat.horizontalAlignment');
      }
      if (args.verticalAlignment) {
        userEnteredFormat.verticalAlignment = (args.verticalAlignment as string).toUpperCase();
        fields.push('userEnteredFormat.verticalAlignment');
      }

      if (!fields.length) throw new Error('Provide at least one formatting option.');

      await sheetsApi.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: [{
            repeatCell: {
              range: gridRange,
              cell: { userEnteredFormat: userEnteredFormat as sheets_v4.Schema$CellFormat },
              fields: fields.join(','),
            },
          }],
        },
      });

      return JSON.stringify({ formatted: true, range: rangeName, spreadsheetId });
    }

    // ── Add conditional formatting ──
    case 'add_conditional_formatting': {
      const spreadsheetId = args.spreadsheetId as string;
      const rangeName = args.range as string;
      const ruleIndex = args.ruleIndex as number | undefined;

      if (ruleIndex !== undefined && (typeof ruleIndex !== 'number' || ruleIndex < 0)) {
        throw new Error('ruleIndex must be a non-negative integer when provided.');
      }

      const conditionValues = parseConditionValues(args.conditionValues);
      const gradientPoints = parseGradientPoints(args.gradientPoints);

      const { sheets: sheetsData, sheetTitles } = await fetchSheetsWithRules(sheetsApi, spreadsheetId);
      const gridRange = parseA1Range(rangeName, sheetsData as unknown as sheets_v4.Schema$Sheet[]);

      // Find target sheet
      const targetSheet = sheetsData.find(
        s => ((s.properties as Record<string, unknown>)?.sheetId as number) === gridRange.sheetId,
      );
      if (!targetSheet) throw new Error('Target sheet not found.');

      const currentRules = (targetSheet.conditionalFormats as Record<string, unknown>[]) || [];
      const insertAt = ruleIndex ?? currentRules.length;
      if (insertAt > currentRules.length) {
        const title = ((targetSheet.properties as Record<string, unknown>)?.title as string) || 'Unknown';
        throw new Error(`ruleIndex ${insertAt} is out of range for sheet "${title}" (count: ${currentRules.length}).`);
      }

      let newRule: Record<string, unknown>;
      let ruleDesc: string;
      let formatDesc: string;

      if (gradientPoints) {
        newRule = buildGradientRule([gridRange], gradientPoints);
        ruleDesc = 'gradient';
        formatDesc = `gradient points ${gradientPoints.length}`;
      } else {
        const condType = args.conditionType as string;
        if (!condType) throw new Error('conditionType is required for boolean rules (or provide gradientPoints).');
        const built = buildBooleanRule(
          [gridRange],
          condType,
          conditionValues,
          args.backgroundColor as string | undefined,
          args.textColor as string | undefined,
        );
        newRule = built.rule;
        ruleDesc = built.condTypeNormalized;

        const parts: string[] = [];
        if (args.backgroundColor) parts.push(`background ${args.backgroundColor}`);
        if (args.textColor) parts.push(`text ${args.textColor}`);
        formatDesc = parts.length ? parts.join(', ') : 'format applied';
      }

      const addRuleRequest: Record<string, unknown> = { rule: newRule };
      if (ruleIndex !== undefined) addRuleRequest.index = ruleIndex;

      await sheetsApi.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: { requests: [{ addConditionalFormatRule: addRuleRequest }] },
      });

      // Build updated rules state for summary
      const newRulesState = [...currentRules];
      newRulesState.splice(insertAt, 0, newRule);
      const sheetTitle = ((targetSheet.properties as Record<string, unknown>)?.title as string) || 'Unknown';
      const stateText = formatConditionalRulesSection(sheetTitle, newRulesState, sheetTitles, '');

      const valuesDesc = conditionValues?.length ? ` with values [${conditionValues.join(', ')}]` : '';
      return JSON.stringify({
        added: true,
        range: rangeName,
        ruleType: ruleDesc,
        format: formatDesc,
        valuesDesc,
        spreadsheetId,
        currentRules: stateText,
      });
    }

    // ── Update conditional formatting ──
    case 'update_conditional_formatting': {
      const spreadsheetId = args.spreadsheetId as string;
      const ruleIndex = args.ruleIndex as number;
      const rangeName = args.range as string | undefined;
      const sheetName = args.sheetName as string | undefined;

      if (typeof ruleIndex !== 'number' || ruleIndex < 0) {
        throw new Error('ruleIndex must be a non-negative integer.');
      }

      const conditionValues = parseConditionValues(args.conditionValues);
      const gradientPoints = parseGradientPoints(args.gradientPoints);

      const { sheets: sheetsData, sheetTitles } = await fetchSheetsWithRules(sheetsApi, spreadsheetId);

      let targetSheet: Record<string, unknown> | undefined;
      let gridRange: sheets_v4.Schema$GridRange | undefined;

      if (rangeName) {
        gridRange = parseA1Range(rangeName, sheetsData as unknown as sheets_v4.Schema$Sheet[]);
        targetSheet = sheetsData.find(
          s => ((s.properties as Record<string, unknown>)?.sheetId as number) === gridRange!.sheetId,
        );
      } else {
        targetSheet = selectSheet(sheetsData, sheetName);
      }

      if (!targetSheet) throw new Error('Target sheet not found.');

      const sheetProps = (targetSheet.properties as Record<string, unknown>) || {};
      const sheetId = sheetProps.sheetId as number;
      const sheetTitle = (sheetProps.title as string) || `Sheet ${sheetId}`;

      const rules = (targetSheet.conditionalFormats as Record<string, unknown>[]) || [];
      if (ruleIndex >= rules.length) {
        throw new Error(`ruleIndex ${ruleIndex} is out of range for sheet "${sheetTitle}" (count: ${rules.length}).`);
      }

      const existingRule = rules[ruleIndex];
      const rangesToUse = rangeName
        ? [gridRange!]
        : ((existingRule.ranges as Record<string, unknown>[]) || [{ sheetId }]);

      let newRule: Record<string, unknown>;
      let ruleDesc: string;
      let formatDesc: string;

      if (gradientPoints) {
        // Replace with new gradient rule
        newRule = buildGradientRule(rangesToUse as sheets_v4.Schema$GridRange[], gradientPoints);
        ruleDesc = 'gradient';
        formatDesc = `gradient points ${gradientPoints.length}`;
      } else if (existingRule.gradientRule) {
        // Existing gradient — can only update range or gradient points
        if (args.backgroundColor || args.textColor || args.conditionType || conditionValues) {
          throw new Error(
            'Existing rule is a gradient. Provide gradientPoints to update it, or omit formatting/condition params to keep unchanged.',
          );
        }
        newRule = {
          ranges: rangesToUse,
          gradientRule: existingRule.gradientRule,
        };
        ruleDesc = 'gradient';
        formatDesc = 'gradient (unchanged)';
      } else {
        // Boolean rule update
        const existingBoolean = (existingRule.booleanRule as Record<string, unknown>) || {};
        const existingCondition = (existingBoolean.condition as Record<string, unknown>) || {};
        const existingFormat = structuredClone((existingBoolean.format as Record<string, unknown>) || {});

        const condType = ((args.conditionType as string) || (existingCondition.type as string) || '').toUpperCase();
        if (!condType) throw new Error('condition_type is required for boolean rules.');
        if (!CONDITION_TYPES.has(condType)) {
          throw new Error(`condition_type must be one of ${[...CONDITION_TYPES].sort().join(', ')}.`);
        }

        const condValues = conditionValues
          ? conditionValues.map(v => ({ userEnteredValue: String(v) }))
          : (existingCondition.values as Record<string, string>[] | undefined);

        // Merge format updates
        const newFormat = structuredClone(existingFormat);
        if (args.backgroundColor !== undefined) {
          const bgParsed = parseHexColor(args.backgroundColor as string);
          if (bgParsed) newFormat.backgroundColor = bgParsed;
          else delete newFormat.backgroundColor;
        }
        if (args.textColor !== undefined) {
          const txtParsed = parseHexColor(args.textColor as string);
          const tf = structuredClone((newFormat.textFormat as Record<string, unknown>) || {});
          if (txtParsed) tf.foregroundColor = txtParsed;
          else delete tf.foregroundColor;
          if (Object.keys(tf).length) newFormat.textFormat = tf;
          else delete newFormat.textFormat;
        }

        if (!Object.keys(newFormat).length) {
          throw new Error('At least one format option must remain on the rule.');
        }

        const condition: Record<string, unknown> = { type: condType };
        if (condValues) condition.values = condValues;

        newRule = {
          ranges: rangesToUse,
          booleanRule: { condition, format: newFormat },
        };
        ruleDesc = condType;

        const fmtParts: string[] = [];
        if (newFormat.backgroundColor) fmtParts.push('background updated');
        const tf = newFormat.textFormat as Record<string, unknown> | undefined;
        if (tf?.foregroundColor) fmtParts.push('text color updated');
        formatDesc = fmtParts.length ? fmtParts.join(', ') : 'format preserved';
      }

      await sheetsApi.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: [{
            updateConditionalFormatRule: {
              index: ruleIndex,
              sheetId,
              rule: newRule,
            },
          }],
        },
      });

      // Build updated rules state
      const newRulesState = [...rules];
      newRulesState[ruleIndex] = newRule;
      const stateText = formatConditionalRulesSection(sheetTitle, newRulesState, sheetTitles, '');

      const valuesDesc = conditionValues?.length ? ` with values [${conditionValues.join(', ')}]` : '';
      return JSON.stringify({
        updated: true,
        ruleIndex,
        sheetTitle,
        ruleType: ruleDesc,
        format: formatDesc,
        valuesDesc,
        spreadsheetId,
        currentRules: stateText,
      });
    }

    // ── Delete conditional formatting ──
    case 'delete_conditional_formatting': {
      const spreadsheetId = args.spreadsheetId as string;
      const ruleIndex = args.ruleIndex as number;
      const sheetName = args.sheetName as string | undefined;

      if (typeof ruleIndex !== 'number' || ruleIndex < 0) {
        throw new Error('ruleIndex must be a non-negative integer.');
      }

      const { sheets: sheetsData, sheetTitles } = await fetchSheetsWithRules(sheetsApi, spreadsheetId);
      const targetSheet = selectSheet(sheetsData, sheetName);

      const sheetProps = (targetSheet.properties as Record<string, unknown>) || {};
      const sheetId = sheetProps.sheetId as number;
      const sheetTitle = (sheetProps.title as string) || `Sheet ${sheetId}`;

      const rules = (targetSheet.conditionalFormats as Record<string, unknown>[]) || [];
      if (ruleIndex >= rules.length) {
        throw new Error(`ruleIndex ${ruleIndex} is out of range for sheet "${sheetTitle}" (count: ${rules.length}).`);
      }

      await sheetsApi.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: [{
            deleteConditionalFormatRule: { index: ruleIndex, sheetId },
          }],
        },
      });

      // Build updated rules state
      const newRulesState = [...rules];
      newRulesState.splice(ruleIndex, 1);
      const stateText = formatConditionalRulesSection(sheetTitle, newRulesState, sheetTitles, '');

      return JSON.stringify({
        deleted: true,
        ruleIndex,
        sheetTitle,
        spreadsheetId,
        currentRules: stateText,
      });
    }

    default:
      throw new Error(`Unknown sheets tool: ${name}`);
  }
}
