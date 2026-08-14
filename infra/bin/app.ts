import { App } from "aws-cdk-lib";
import { buildStacks } from "../lib/stacks";

const app = new App();
buildStacks(app);
