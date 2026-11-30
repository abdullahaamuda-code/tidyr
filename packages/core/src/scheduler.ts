import type { SpotlessDb } from './sqlite-store.js';

export interface ScheduleConfig {
  enabled: boolean;
  dayOfWeek: 'SUN' | 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT';
  timeHHMM: string;
  notifyOnly: true;
}

/**
 * Manages the weekly scan-only notification schedule.
 * By contract, scheduled runs NEVER auto-delete or modify files.
 */
export class WeeklyScanScheduler {
  private readonly store: SpotlessDb;

  constructor(store: SpotlessDb) {
    this.store = store;
  }

  public saveConfig(cfg: Omit<ScheduleConfig, 'notifyOnly'>): ScheduleConfig {
    const full: ScheduleConfig = { ...cfg, notifyOnly: true };
    this.store.db
      .prepare(
        `INSERT INTO settings_meta (key, value_json, updated_at)
         VALUES ('weekly_schedule', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
      )
      .run(JSON.stringify(full), new Date().toISOString());
    return full;
  }

  public getConfig(): ScheduleConfig {
    const row = this.store.db
      .prepare("SELECT value_json FROM settings_meta WHERE key = 'weekly_schedule'")
      .get() as { value_json: string } | undefined;

    if (!row) {
      return { enabled: false, dayOfWeek: 'SUN', timeHHMM: '10:00', notifyOnly: true };
    }
    return { ...(JSON.parse(row.value_json) as Omit<ScheduleConfig, 'notifyOnly'>), notifyOnly: true };
  }

  public buildSchtasksArgs(exePath: string, cfg: ScheduleConfig): string[] {
    return [
      '/Create',
      '/F',
      '/SC',
      'WEEKLY',
      '/D',
      cfg.dayOfWeek,
      '/ST',
      cfg.timeHHMM,
      '/TN',
      'SpotlessWeeklyScan',
      '/TR',
      `"${exePath}" --scan-notify-only`,
    ];
  }
}
