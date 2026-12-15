// DOM helper shared by the popup and the backup page.
'use strict';

const YAS_DOM = {
  el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  },
};
