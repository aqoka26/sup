-- Асинхронные задачи ИИ (анализ техники по видео): резерв лимита, параметры и модель задачи.
-- input_media_id хранит имя файла во временном хранилище Gemini (удаляется после анализа).
ALTER TABLE ai_jobs ADD COLUMN usage_id TEXT;
ALTER TABLE ai_jobs ADD COLUMN params_json TEXT CHECK (params_json IS NULL OR json_valid(params_json));
ALTER TABLE ai_jobs ADD COLUMN model TEXT;
