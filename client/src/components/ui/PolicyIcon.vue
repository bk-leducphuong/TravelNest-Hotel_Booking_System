<script setup>
  import { computed } from 'vue';
  import {
    Baby,
    Ban,
    Banknote,
    CalendarX,
    Car,
    CigaretteOff,
    CircleParking,
    CircleParkingOff,
    Coffee,
    CreditCard,
    Dog,
    IdCard,
    Info,
    PawPrint,
    Receipt,
    ShieldCheck,
    TriangleAlert,
    UserCheck,
    Users,
    UsersRound,
    Utensils,
    Wallet,
    Wifi,
  } from 'lucide-vue-next';

  const props = defineProps({
    icon: { type: String, default: '' },
    policyType: { type: String, default: '' },
    size: { type: [Number, String], default: 18 },
  });

  // The API stores a free-form icon key on hotel_policies. Map the known seed
  // values first, then fall back to the policy type for custom rows.
  const ICONS_BY_KEY = {
    cancel: CalendarX,
    'calendar-cancel': CalendarX,
    'no-refund': Ban,
    child: Baby,
    family: Users,
    'adults-only': UserCheck,
    pet: PawPrint,
    dog: Dog,
    'no-pets': Ban,
    'credit-card': CreditCard,
    payment: CreditCard,
    deposit: Wallet,
    'no-smoking': CigaretteOff,
    'smoke-free': CigaretteOff,
    warning: TriangleAlert,
    shield: ShieldCheck,
    'id-card': IdCard,
    age: UserCheck,
    internet: Wifi,
    wifi: Wifi,
    parking: CircleParking,
    car: Car,
    'no-parking': CircleParkingOff,
    breakfast: Coffee,
    food: Utensils,
    group: UsersRound,
    fees: Receipt,
    money: Banknote,
  };

  const ICONS_BY_TYPE = {
    cancellation: CalendarX,
    children: Baby,
    pets: PawPrint,
    payment: CreditCard,
    smoking: CigaretteOff,
    damage: TriangleAlert,
    age_restriction: IdCard,
    internet: Wifi,
    parking: CircleParking,
    breakfast: Coffee,
    group_booking: UsersRound,
    additional_fees: Receipt,
    other: Info,
  };

  const iconComponent = computed(
    () => ICONS_BY_KEY[props.icon] || ICONS_BY_TYPE[props.policyType] || Info
  );
</script>

<template>
  <component
    :is="iconComponent"
    class="policy-icon"
    :size="size"
    :stroke-width="1.8"
    aria-hidden="true"
    focusable="false"
  />
</template>
