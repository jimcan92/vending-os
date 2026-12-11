<!-- The client logo on a white rounded badge (reads well on the teals). -->
<script lang="ts">
	import { brand } from '#lib/brand.ts';

	let { class: klass = '' }: { class?: string } = $props();
</script>

<div class="flex items-center justify-center rounded-[22%] bg-white shadow-xl shadow-deepest/40 {klass}">
	<!-- Not draggable: a mouse hold on the logo must not start a native image drag. -->
	<img src={brand.logo} alt="" draggable="false" class="h-[78%] w-[78%] object-contain select-none" />
</div>
