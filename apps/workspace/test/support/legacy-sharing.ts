export const legacyGrants = `
 DROP TRIGGER tome_forget_file;
 DROP TRIGGER tome_forget_notes;
 DROP VIEW tome_app_shared_notes;
 DROP VIEW tome_app_shared_resources;
 CREATE TABLE tome_app_file_grants(member_id TEXT,attachment_id TEXT);
 CREATE TABLE tome_app_note_grants(group_id TEXT,member_id TEXT,access TEXT);
 ALTER TABLE tome_app_resource_grants DROP COLUMN actions;
 DROP TABLE tome_app_agent_memory;
 DELETE FROM tome_app_migrations WHERE id>=13;
`;
