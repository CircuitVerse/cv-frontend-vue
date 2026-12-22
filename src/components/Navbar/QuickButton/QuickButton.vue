<template>
    <div class="quick-btn" id='quick-btn-id' @ondragover="dragover">
        <div id="dragQPanel" class="panel-drag">
            <!-- <DragSvgDots /> -->
            <div class="drag-dot-svg"></div>
        </div>
        <div>
            <button
                type="button"
                class="quick-btn-save-online"
                :title="t('simulator.save_online')"
                @click="saveOnline"
            ></button>
        </div>
        <div>
            <button
                type="button"
                class="quick-btn-save"
                :title="t('simulator.save_offline')"
                @click="saveOffline"
            ></button>
        </div>
        <div>
            <button
                type="button"
                class="quick-btn-delete"
                :title="t('simulator.tooltip.delete_selected')"
                @click="deleteSelectedItem"
            ></button>
        </div>
        <div>
            <button
                type="button"
                class="quick-btn-download"
                :title="t('simulator.tooltip.download_as_image')"
                @click="createSaveAsImgPrompt"
            ></button>
        </div>
        <div>
            <button
                type="button"
                class="quick-btn-zoom-fit"
                :title="t('simulator.tooltip.fit_to_screen')"
                @click="zoomToFit"
            ></button>
        </div>
        <div>
            <button
                type="button"
                class="quick-btn-undo"
                :title="t('simulator.undo')"
                @click="undoit"
            ></button>
        </div>
        <div>
            <button
                type="button"
                class="quick-btn-redo"
                :title="t('simulator.tooltip.redo')"
                @click="redoit"
            ></button>
        </div>
        <div>
            <button
                type="button"
                class="quick-btn-view"
                :title="t('simulator.preview_circuit')"
                @click="view"
            >
                <i style="color: #ddd" class="fas fa-expand-arrows-alt"></i>
            </button>
        </div>
        <div class="zoom-slider">
            <button class="zoom-slider-decrement" @click="decrement">-</button>
            <input
                id="customRange1"
                type="range"
                class="custom-range"
                min="0"
                max="45"
                step="1"
            />
            <span id="slider_value"></span>
            <button class="zoom-slider-increment" @click="increment">+</button>
        </div>
    </div>
    <div id="exitView"></div>
</template>

<script lang="ts" setup>
import { useI18n } from 'vue-i18n';
import { saveOnline, saveOffline, deleteSelectedItem, createSaveAsImgPrompt, zoomToFit, undoit, redoit, view, decrement, increment } from './QuickButton';

const { t } = useI18n();

function dragover(): void {
    const quickBtn: HTMLElement | null = document.querySelector('.quick-btn')
    if (quickBtn) {
        quickBtn.style.boxShadow = 'none'
        quickBtn.style.background = 'var(--bg-navbar)'
    }
}
</script>

<style>
/* @import url('./QuickButton.css'); */

.panel-drag {
    cursor: move;
    opacity: 0.6;
    /* display: grid;
  grid-template-columns: 1fr 1fr;
  grid-template-rows: 1fr 1fr 1fr 1fr 1fr 1fr;
  padding: 6px 0;
  width: 1px; */
}
.quick-btn {
    background: var(--bg-navbar);
    border-top: 1.5px solid var(--qp-br-tl);
    border-left: 1.5px solid var(--qp-br-tl);
    border-right: 1.5px solid var(--qp-br-rd);
    border-bottom: 1.5px solid var(--qp-br-rd);
}

.quick-btn {
    display: flex;
    position: absolute;
    width: 400px;
    height: 33px;
    top: calc(var(--tabs-height, 30px) + 60px);
    right: 280px;
    border-radius: 7px;
    z-index: 100;
    transition: top 0.2s ease-in-out;
}

.quick-btn > div {
    margin: auto;
}

.quick-btn > div > button {
    margin: auto;
    border: none;
}

.drag-dot-svg {
    width: 12px;
    height: 20px;
    background: url(../../../styles/css/assets/shortcuts/dragDots.svg)
        center/contain;
    display: block;
    margin-left: 4px;
}

.quick-btn-save-online {
    background: url(../../../styles/css/assets/shortcuts/save-online.svg)
        center/cover;
    width: 21.43px;
    height: 15.2px;
    display: block;
}

.quick-btn-save {
    background: url(../../../styles/css/assets/shortcuts/save.svg) center/cover;
    width: 15.2px;
    height: 15.2px;
    display: block;
}

.quick-btn-delete {
    background: url(../../../styles/css/assets/shortcuts/delete.svg) center/cover;
    width: 20px;
    height: 15.2px;
    display: block;
}

.quick-btn-download {
    background: url(../../../styles/css/assets/shortcuts/download.svg)
        center/cover;
    width: 15.2px;
    height: 15.2px;
    display: block;
}

.quick-btn-zoom-fit {
    background: url(../../../styles/css/assets/shortcuts/fit.svg) center/cover;
    width: 15.2px;
    height: 15.2px;
    display: block;
}

.quick-btn-undo {
    background: url(../../../styles/css/assets/shortcuts/undo.svg) center/cover;
    width: 15.2px;
    height: 16.2px;
    display: block;
}

.quick-btn-redo {
    background: url(../../../styles/css/assets/shortcuts/redo.svg) center/cover;
    width: 15.2px;
    height: 16.2px;
    display: block;
}

.quick-btn-view {
    color: white
}

.zoom-slider {
    color: white;
    font-size: 20px;
    padding-top: 0.2rem;
}

.zoom-slider-decrement {
    position: relative;
    padding-right: 4px;
    bottom: 0.3rem;
}
.zoom-slider-increment {
    position: relative;
    padding-left: 4px;
    bottom: 0.3rem;
}

.custom-range {
    width: 80px !important;
}
.custom-range::-moz-range-track {
    height: 1px;
}

.custom-range::-moz-range-thumb {
    width: 10px;
    height: 10px;
    background-color: white;
    border: 0;
    border-radius: 50%;
    cursor: pointer;
}
.custom-range:focus::-moz-range-thumb {
    box-shadow: 0 0 0 1px #fff, 0 0 0 0.2rem rgba(75, 86, 99, 0.25);
}

input[type='range'] {
    -webkit-appearance: none;
}

input[type='range']::-webkit-slider-runnable-track {
    height: 1px;
}

input[type='range']::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 10px;
    height: 10px;
    background-color: white;
    border: 0;
    border-radius: 50%;
    cursor: pointer;
}

@media (max-width: 991px) {
    .quick-btn-save-online {
        background: url(../../../styles/css/assets/shortcuts/save-online.svg) center/cover;
        width: 25.45px;
        height: 17.85px;
        display: block;
    }

    .quick-btn-save {
        background: url(../../../styles/css/assets/shortcuts/save.svg) center/cover;
        width: 19px;
        height: 19px;
        display: block;
    }

    .quick-btn-delete {
        background: url(../../../styles/css/assets/shortcuts/delete.svg) center/cover;
        width: 25px;
        height: 19px;
        display: block;
    }

    .quick-btn-download {
        background: url(../../../styles/css/assets/shortcuts/download.svg) center/cover;
        width: 19px;
        height: 19px;
        display: block;
    }

    .quick-btn-zoom-fit {
        background: url(../../../styles/css/assets/shortcuts/fit.svg) center/cover;
        width: 19px;
        height: 19px;
        display: block;
    }

    .quick-btn-undo {
        background: url(../../../styles/css/assets/shortcuts/undo.svg) center/cover;
        width: 19px;
        height: 20.25px;
        display: block;
    }

    .quick-btn-redo {
        background: url(../../../styles/css/assets/shortcuts/redo.svg) center/cover;
        width: 19px;
        height: 20.25px;
        display: block;
    }

    .quick-btn-timing {
        font-size: 1.2rem;
    }

    .quick-btn-view {
        font-size: 1.25rem;
    }
}
</style>
