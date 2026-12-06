<script>
  import MediaImage from '@/components/ui/MediaImage.vue';
  import { parseImageList, getImagePath, getImageUrl } from '@/utils/images';
  export default {
    components: { MediaImage },
    props: {
      room_list: { type: Array, default: () => [] },
      hotelImages: { type: Array, default: () => [] },
      isOpenImageGallery: Boolean,
    },
    emits: ['close-image-gallery'],
    data() {
      return { selected: 0, viewerOpen: false, viewerIndex: 0 };
    },
    computed: {
      currentImages() {
        return this.selected === 0
          ? this.hotelImages
          : parseImageList(
              this.room_list.find((room) => room.room_id === this.selected)?.room_image_urls
            ).map(getImagePath);
      },
      previewImages() {
        return this.currentImages.map(getImageUrl).filter(Boolean);
      },
    },
    methods: {
      selectRoom(room) {
        this.selected = room === 0 ? 0 : room.room_id;
      },
      openViewer(index) {
        this.viewerIndex = index;
        this.viewerOpen = true;
      },
    },
  };
</script>
<template>
  <el-dialog
    :model-value="isOpenImageGallery"
    :title="$t('guest.photos')"
    class="photo-gallery-dialog"
    width="960px"
    @close="$emit('close-image-gallery')"
  >
    <div class="gallery-tabs" :aria-label="$t('guest.photos')">
      <button
        type="button"
        class="guest-button guest-button-secondary"
        :aria-pressed="selected === 0"
        @click="selectRoom(0)"
      >
        {{ $t('gallery.overview') }}
      </button>
      <button
        v-for="room in room_list"
        :key="room.room_id"
        type="button"
        class="guest-button guest-button-secondary"
        :aria-pressed="selected === room.room_id"
        @click="selectRoom(room)"
      >
        {{ room.room_name }}
      </button>
    </div>
    <div class="gallery-scroll">
      <div class="gallery-images">
        <button
          v-for="(image, index) in currentImages"
          :key="`${image}-${index}`"
          type="button"
          class="gallery-photo"
          @click="openViewer(index)"
        >
          <MediaImage :src="image" :alt="$t('guest.openPhoto', { count: index + 1 })" />
        </button>
      </div>
      <p v-if="!currentImages.length">{{ $t('guest.noPhoto') }}</p>
    </div>
  </el-dialog>
  <el-image-viewer
    v-if="viewerOpen"
    :url-list="previewImages"
    :initial-index="viewerIndex"
    teleported
    hide-on-click-modal
    @close="viewerOpen = false"
  />
</template>
<style scoped>
  .gallery-tabs {
    display: flex;
    flex-wrap: wrap;
    flex: 0 0 auto;
    gap: 8px;
    margin-bottom: 20px;
  }
  .gallery-tabs [aria-pressed='true'] {
    background: var(--tn-soft);
    border-color: var(--tn-brand);
  }
  .gallery-scroll {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding-right: 8px;
    scrollbar-gutter: stable;
    scrollbar-width: thin;
    scrollbar-color: var(--tn-border) transparent;
  }
  .gallery-scroll::-webkit-scrollbar {
    width: 8px;
  }
  .gallery-scroll::-webkit-scrollbar-thumb {
    background: var(--tn-border);
    border-radius: 999px;
  }
  .gallery-images {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }
  .gallery-photo {
    display: block;
    width: 100%;
    padding: 0;
    border: 0;
    border-radius: 14px;
    background: none;
    line-height: 0;
    cursor: zoom-in;
  }
  .gallery-photo:focus-visible {
    outline: 2px solid var(--tn-brand);
    outline-offset: 3px;
  }
  .gallery-photo:hover .guest-media {
    filter: brightness(0.94);
  }
  .gallery-images .guest-media {
    aspect-ratio: 4/3;
  }
  @media (max-width: 600px) {
    .gallery-images {
      grid-template-columns: 1fr;
    }
  }
</style>
<style>
  .photo-gallery-dialog {
    display: flex;
    flex-direction: column;
    max-height: 90dvh;
    margin: 4vh auto;
    border-radius: 20px;
  }
  .photo-gallery-dialog .el-dialog__body {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
  }
</style>
