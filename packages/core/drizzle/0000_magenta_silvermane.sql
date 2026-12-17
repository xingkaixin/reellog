CREATE TABLE `episodes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`media_id` integer NOT NULL,
	`season_id` integer NOT NULL,
	`tmdb_episode_id` integer,
	`season_number` integer NOT NULL,
	`episode_number` integer NOT NULL,
	`name` text NOT NULL,
	`overview` text,
	`air_date` text,
	`runtime_minutes` integer,
	`vote_average` real,
	`still_path` text,
	FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`season_id`) REFERENCES `seasons`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `episodes_media_se_uidx` ON `episodes` (`media_id`,`season_number`,`episode_number`);--> statement-breakpoint
CREATE INDEX `episodes_season_idx` ON `episodes` (`season_id`);--> statement-breakpoint
CREATE TABLE `genres` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`tmdb_genre_id` integer NOT NULL,
	`name` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `genres_tmdb_uidx` ON `genres` (`tmdb_genre_id`);--> statement-breakpoint
CREATE TABLE `keywords` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`tmdb_keyword_id` integer NOT NULL,
	`name` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `keywords_tmdb_uidx` ON `keywords` (`tmdb_keyword_id`);--> statement-breakpoint
CREATE TABLE `media` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`media_type` text NOT NULL,
	`tmdb_id` integer,
	`imdb_id` text,
	`title` text NOT NULL,
	`original_title` text,
	`overview` text,
	`release_date` text,
	`runtime_minutes` integer,
	`tmdb_status` text,
	`vote_average` real,
	`vote_count` integer,
	`poster_path` text,
	`backdrop_path` text,
	`season_count` integer,
	`episode_count` integer,
	`metadata_synced_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `media_type_tmdb_uidx` ON `media` (`media_type`,`tmdb_id`);--> statement-breakpoint
CREATE INDEX `media_imdb_idx` ON `media` (`imdb_id`);--> statement-breakpoint
CREATE TABLE `media_credits` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`media_id` integer NOT NULL,
	`person_id` integer NOT NULL,
	`role_type` text NOT NULL,
	`character_name` text,
	`display_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `media_credits_media_idx` ON `media_credits` (`media_id`);--> statement-breakpoint
CREATE TABLE `media_genres` (
	`media_id` integer NOT NULL,
	`genre_id` integer NOT NULL,
	PRIMARY KEY(`media_id`, `genre_id`),
	FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`genre_id`) REFERENCES `genres`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `media_keywords` (
	`media_id` integer NOT NULL,
	`keyword_id` integer NOT NULL,
	PRIMARY KEY(`media_id`, `keyword_id`),
	FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`keyword_id`) REFERENCES `keywords`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `media_tags` (
	`media_id` integer NOT NULL,
	`tag_id` integer NOT NULL,
	PRIMARY KEY(`media_id`, `tag_id`),
	FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `notes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`media_id` integer NOT NULL,
	`season_number` integer,
	`episode_number` integer,
	`content` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `notes_media_idx` ON `notes` (`media_id`);--> statement-breakpoint
CREATE TABLE `people` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`tmdb_person_id` integer NOT NULL,
	`name` text NOT NULL,
	`profile_path` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `people_tmdb_uidx` ON `people` (`tmdb_person_id`);--> statement-breakpoint
CREATE TABLE `seasons` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`media_id` integer NOT NULL,
	`tmdb_season_id` integer,
	`season_number` integer NOT NULL,
	`name` text NOT NULL,
	`overview` text,
	`air_date` text,
	`poster_path` text,
	`episode_count` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `seasons_media_num_uidx` ON `seasons` (`media_id`,`season_number`);--> statement-breakpoint
CREATE TABLE `source_links` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`media_id` integer NOT NULL,
	`provider` text NOT NULL,
	`external_id` text NOT NULL,
	`external_url` text,
	`last_synced_at` text NOT NULL,
	FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `source_links_provider_ext_uidx` ON `source_links` (`provider`,`external_id`);--> statement-breakpoint
CREATE INDEX `source_links_media_idx` ON `source_links` (`media_id`);--> statement-breakpoint
CREATE TABLE `sync_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`provider` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`added_count` integer DEFAULT 0 NOT NULL,
	`events_count` integer DEFAULT 0 NOT NULL,
	`status` text NOT NULL,
	`error_message` text
);
--> statement-breakpoint
CREATE TABLE `tags` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tags_name_uidx` ON `tags` (`name`);--> statement-breakpoint
CREATE TABLE `user_library` (
	`media_id` integer PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`liked` integer DEFAULT false NOT NULL,
	`first_watched_at` text,
	`last_watched_at` text,
	`added_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `user_library_status_idx` ON `user_library` (`status`);--> statement-breakpoint
CREATE INDEX `user_library_last_watched_idx` ON `user_library` (`last_watched_at`);--> statement-breakpoint
CREATE TABLE `watch_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`media_id` integer NOT NULL,
	`episode_id` integer,
	`watched_at` text,
	`source` text NOT NULL,
	`source_event_key` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`episode_id`) REFERENCES `episodes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `watch_events_source_key_uidx` ON `watch_events` (`source_event_key`);--> statement-breakpoint
CREATE INDEX `watch_events_media_idx` ON `watch_events` (`media_id`);--> statement-breakpoint
CREATE INDEX `watch_events_episode_idx` ON `watch_events` (`episode_id`);