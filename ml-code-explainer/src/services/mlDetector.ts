import { CodeContext } from './contextCollector';

export type MLCategory = 'preprocessing' | 'training' | 'evaluation' | 'inference' | 'visualization' | 'general';
export type MLEmotion  = 'Neutral' | 'Flustered' | 'Angry' | 'Soft';

export interface MLLibrary {
    name : string;
    alias: string | null;
}

export interface MLContext {
    libraries: MLLibrary[];
    category : MLCategory;
    issues   : string[];
    emotion  : MLEmotion;
}

// Common ML/data-science packages and their typical import aliases
const KNOWN_LIBS: Record<string, string> = {
    pandas        : 'pd',
    numpy         : 'np',
    sklearn       : 'sklearn',
    'scikit-learn': 'sklearn',
    torch         : 'torch',
    tensorflow    : 'tf',
    keras         : 'keras',
    xgboost       : 'xgb',
    lightgbm      : 'lgb',
    transformers  : 'transformers',
    matplotlib    : 'plt',
    seaborn       : 'sns',
    scipy         : 'scipy',
    cv2           : 'cv2',
    PIL           : 'PIL',
    datasets      : 'datasets',
};

// Maps code patterns to pipeline stage and the emotion Yuna should show
const STAGE_RULES: Array<{
    category: MLCategory;
    emotion : MLEmotion;
    tests   : RegExp[];
}> = [
    {
        category: 'preprocessing',
        emotion : 'Soft',
        tests   : [
            /fit_transform|StandardScaler|MinMaxScaler|RobustScaler|LabelEncoder|OneHotEncoder/,
            /train_test_split|fillna|dropna|merge|concat|reshape|normalize|tokenizer\.(encode|decode)/,
            /\.drop\(|\.rename\(|\.astype\(|\.get_dummies\(|\.map\(|\.apply\(/,
        ],
    },
    {
        category: 'training',
        emotion : 'Flustered',
        tests   : [
            /\.fit\((?!_transform)|\.train\(|optimizer\.(?:step|zero_grad)|loss\.backward/,
            /model\.train\(\)|epoch|batch_size|learning_rate|scheduler\.step/,
            /criterion\(|CrossEntropyLoss|MSELoss|BCELoss/,
        ],
    },
    {
        category: 'evaluation',
        emotion : 'Neutral',
        tests   : [
            /\.score\(|accuracy_score|f1_score|roc_auc|precision_recall|confusion_matrix|classification_report/,
            /model\.eval\(\)|torch\.no_grad|\.evaluate\(|val_loss|val_acc/,
            /mean_squared_error|r2_score|log_loss/,
        ],
    },
    {
        category: 'inference',
        emotion : 'Neutral',
        tests   : [
            /\.predict\(|pipeline\.predict|\.inference|\.generate\(|model\((?!None)/,
            /with torch\.no_grad|@torch\.jit|onnx|torch\.export/,
        ],
    },
    {
        category: 'visualization',
        emotion : 'Soft',
        tests   : [
            /plt\.|sns\.|\.plot\(|\.hist\(|\.scatter\(|\.show\(|\.figure\(|subplot|imshow/,
        ],
    },
];

export function detectMLContext(codeCtx: CodeContext): MLContext {
    const { line, imports } = codeCtx;
    const importBlock = imports.join('\n');

    // ── Library detection ───────────────────────────────────────────────────────
    const libraries: MLLibrary[] = [];
    for (const [lib, defaultAlias] of Object.entries(KNOWN_LIBS)) {
        const re = new RegExp(
            `import\\s+${lib}(?:\\s+as\\s+(\\w+))?|from\\s+${lib}`
        );
        const m = importBlock.match(re);
        if (m) {
            libraries.push({ name: lib, alias: m[1] ?? defaultAlias });
        }
    }

    // ── Stage / category detection (first match wins) ───────────────────────────
    let category: MLCategory = 'general';
    let emotion : MLEmotion  = 'Neutral';
    for (const rule of STAGE_RULES) {
        if (rule.tests.some(re => re.test(line))) {
            category = rule.category;
            emotion  = rule.emotion;
            break;
        }
    }

    // ── ML issue heuristics ─────────────────────────────────────────────────────
    const issues: string[] = [];

    // fit_transform called on test set
    if (/fit_transform\(.*(?:X_test|test_)/.test(line)) {
        issues.push('Data leakage: fit_transform should only be applied to training data, not X_test');
    }

    // fitting on test split variable names
    if (/\.fit\(.*(?:X_test|y_test|test_)/.test(line)) {
        issues.push('Data leakage: model is being fit on test data');
    }

    // accuracy on what looks like an imbalanced context
    if (/accuracy_score/.test(line) && /imbalance|class_weight|SMOTE/.test(importBlock)) {
        issues.push('Imbalanced dataset detected — consider weighted F1 or AUC instead of plain accuracy');
    }

    // predicting before fitting (simple name heuristic)
    if (/\.predict\(/.test(line) && !/\.fit\(/.test(importBlock.slice(0, 200))) {
        issues.push('Verify the model is fitted before calling predict');
    }

    // shape / dimension operations
    if (/\.reshape\(|\.view\(|\.permute\(/.test(line)) {
        issues.push('Shape operation — confirm tensor dimensions align with model expectations');
    }

    if (issues.length > 0) emotion = 'Angry';

    return { libraries, category, issues, emotion };
}
