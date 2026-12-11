<!-- The client logo on a white rounded badge (reads well on the teals). -->
<script lang="ts">
	import { brand } from '#lib/brand.ts';

	let { class: klass = '' }: { class?: string } = $props();
</script>

<div class="rounded-[22%] bg-white p-1.5 shadow-xl shadow-deepest/40 {klass}">
	<img src={brand.logo} alt="{brand.name} logo" class="h-full w-full object-contain" />
</div>
