CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 用户核心目标 (59条)
CREATE TABLE goals (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    goal_text VARCHAR(500) NOT NULL UNIQUE,
    normalized_text VARCHAR(500) NOT NULL,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

-- SOP 文档 (115条，含提取的设备类型)
CREATE TABLE sops (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    sop_id VARCHAR(100) NOT NULL UNIQUE,
    sop_title VARCHAR(500) NOT NULL,
    device_type VARCHAR(50) NOT NULL,
    remark TEXT,
    created_at TIMESTAMP DEFAULT NOW()
);
CREATE INDEX idx_sops_device_type ON sops(device_type);

-- 场景维度 (去重后约40条)
CREATE TABLE scenario_dimensions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    dimension_name VARCHAR(200) NOT NULL UNIQUE
);

-- 场景选项
CREATE TABLE scenario_options (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    dimension_id UUID NOT NULL REFERENCES scenario_dimensions(id) ON DELETE CASCADE,
    option_value VARCHAR(500) NOT NULL,
    normalized_value VARCHAR(500) NOT NULL,
    UNIQUE(dimension_id, option_value)
);
CREATE INDEX idx_scenario_options_dimension ON scenario_options(dimension_id);

-- Goal → SOP 映射
CREATE TABLE goal_sop_mappings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    goal_id UUID NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    sop_id UUID NOT NULL REFERENCES sops(id) ON DELETE CASCADE,
    UNIQUE(goal_id, sop_id)
);

-- 路由规则（核心表）: goal + 场景条件 → SOP
CREATE TABLE routing_rules (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    goal_id UUID NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    sop_id UUID NOT NULL REFERENCES sops(id) ON DELETE CASCADE,
    dimension_id UUID NOT NULL REFERENCES scenario_dimensions(id) ON DELETE CASCADE,
    required_option_id UUID NOT NULL REFERENCES scenario_options(id) ON DELETE CASCADE,
    scenario_number INTEGER NOT NULL,
    UNIQUE(goal_id, sop_id, dimension_id)
);
CREATE INDEX idx_routing_rules_lookup ON routing_rules(goal_id, dimension_id, required_option_id);

-- 导入历史
CREATE TABLE import_history (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    source_file VARCHAR(500) NOT NULL,
    imported_at TIMESTAMP DEFAULT NOW(),
    stats JSONB
);
