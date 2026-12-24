/**
 * @format
 */

import 'react-native';
import React from 'react';
import App from '../App';

// Note: import explicitly to use the types shipped with jest.
import {it, jest} from '@jest/globals';

// Note: test renderer must be required after react-native.
import renderer from 'react-test-renderer';

it('renders correctly', async () => {
  jest.useFakeTimers();
  let tree: renderer.ReactTestRenderer | undefined;
  await renderer.act(async () => {
    tree = renderer.create(<App />);
  });
  await renderer.act(async () => {
    tree?.unmount();
  });
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});
