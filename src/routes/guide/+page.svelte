<script lang="ts">
	const chapters = [
		['0:00', '片頭', 'Title'],
		['0:09', '如何開啟試用版', 'How to open the demo'],
		['0:23', '第一章 顧客購買', '1. Buying an item'],
		['2:24', '第二章 開啟員工模式', '2. Opening staff mode'],
		['3:26', '第三章 首次設定', '3. First-time setup'],
		['7:03', '第四章 日常使用', '4. Daily use'],
		['8:36', '第五章 員工帳號', '5. Staff accounts'],
		['10:10', '重點提醒', 'Key tips']
	] as const;

	let video: HTMLVideoElement | undefined = $state();

	function seek(t: string) {
		if (!video) return;
		const [m, s] = t.split(':').map(Number);
		video.currentTime = m! * 60 + s!;
		void video.play();
	}
</script>

<svelte:head>
	<title>自動販賣機 使用與管理指南 · Vending machine guide</title>
</svelte:head>

<main class="h-full overflow-y-auto select-text">
	<div class="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-8">
		<header>
			<h1 class="text-2xl font-bold">自動販賣機 使用與管理指南</h1>
			<p class="text-white/70">Vending machine guide · 中文旁白，中英字幕 / Mandarin narration, Chinese and English captions</p>
		</header>

		<!-- svelte-ignore a11y_media_has_caption -- captions are burned into the video -->
		<video
			bind:this={video}
			class="aspect-video w-full rounded-xl bg-black"
			src="/guide/video.mp4"
			controls
			playsinline
			preload="metadata"
		></video>

		<a
			class="self-start rounded-lg bg-white px-5 py-3 font-semibold text-black"
			href="/guide/video.mp4?download=1"
			download="vending-machine-guide.mp4"
		>
			下載影片 · Download video (39 MB)
		</a>

		<section>
			<h2 class="mb-2 text-lg font-semibold">章節 · Chapters</h2>
			<ol class="flex flex-col gap-1">
				{#each chapters as [t, zh, en] (t)}
					<li>
						<button class="flex w-full gap-3 rounded-lg px-3 py-2 text-left hover:bg-white/10" onclick={() => seek(t)}>
							<span class="w-12 shrink-0 text-white/60 tabular-nums">{t}</span>
							<span>{zh} <span class="text-white/60">· {en}</span></span>
						</button>
					</li>
				{/each}
			</ol>
		</section>

		<p class="text-white/70">
			試用版 · Demo: <a class="underline" href="/">vending-os.jimcan.net</a> · PIN 123456
		</p>
	</div>
</main>
