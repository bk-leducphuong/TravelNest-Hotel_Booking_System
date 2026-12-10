import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import {
  Ban,
  Baby,
  CalendarX,
  CigaretteOff,
  CreditCard,
  Dog,
  Info,
  PawPrint,
  Receipt,
  Wifi,
} from 'lucide-vue-next';
import PolicyIcon from '@/components/ui/PolicyIcon.vue';

const mountIcon = (props) => mount(PolicyIcon, { props });

describe('PolicyIcon', () => {
  it('maps known icon keys', () => {
    expect(mountIcon({ icon: 'cancel' }).findComponent(CalendarX).exists()).toBe(true);
    expect(mountIcon({ icon: 'no-refund' }).findComponent(Ban).exists()).toBe(true);
    expect(mountIcon({ icon: 'dog' }).findComponent(Dog).exists()).toBe(true);
    expect(mountIcon({ icon: 'credit-card' }).findComponent(CreditCard).exists()).toBe(true);
    expect(mountIcon({ icon: 'wifi' }).findComponent(Wifi).exists()).toBe(true);
    expect(mountIcon({ icon: 'fees' }).findComponent(Receipt).exists()).toBe(true);
  });

  it('falls back to the policy type for custom icon keys', () => {
    expect(
      mountIcon({ icon: 'custom-key', policyType: 'cancellation' })
        .findComponent(CalendarX)
        .exists()
    ).toBe(true);
    expect(
      mountIcon({ icon: 'custom-key', policyType: 'pets' }).findComponent(PawPrint).exists()
    ).toBe(true);
    expect(
      mountIcon({ icon: 'custom-key', policyType: 'children' }).findComponent(Baby).exists()
    ).toBe(true);
    expect(
      mountIcon({ icon: 'custom-key', policyType: 'smoking' }).findComponent(CigaretteOff).exists()
    ).toBe(true);
  });

  it('uses the info icon when nothing matches', () => {
    expect(mountIcon({ icon: 'unknown', policyType: 'unknown' }).findComponent(Info).exists()).toBe(
      true
    );
  });

  it('is decorative and sized through props', () => {
    const wrapper = mountIcon({ policyType: 'payment', size: 24 });
    const svg = wrapper.find('svg');
    expect(svg.attributes('aria-hidden')).toBe('true');
    expect(svg.attributes('width')).toBe('24');
  });
});
