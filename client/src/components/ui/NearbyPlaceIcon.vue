<script setup>
  import { computed } from 'vue';
  import {
    Banknote,
    Building2,
    Bus,
    HeartPulse,
    Landmark,
    MapPin,
    ShoppingBag,
    Sparkles,
    Trees,
    Utensils,
  } from 'lucide-vue-next';
  import { nearbyGroupKey } from '@/utils/nearbyPlaces';

  const props = defineProps({
    category: { type: String, default: 'other' },
    group: { type: String, default: '' },
    size: { type: [Number, String], default: 20 },
  });

  const ICONS_BY_GROUP = {
    food: Utensils,
    shopping: ShoppingBag,
    attractions: Landmark,
    outdoors: Trees,
    culture: Building2,
    transport: Bus,
    health: HeartPulse,
    money: Banknote,
    wellness: Sparkles,
    other: MapPin,
  };

  const iconComponent = computed(
    () => ICONS_BY_GROUP[props.group || nearbyGroupKey(props.category)] || MapPin
  );
</script>

<template>
  <component
    :is="iconComponent"
    :size="size"
    :stroke-width="1.8"
    aria-hidden="true"
    focusable="false"
  />
</template>
